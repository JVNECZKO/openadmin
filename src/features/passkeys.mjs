// Passkey (WebAuthn) enrollment and emergency break-glass recovery.
import crypto from 'node:crypto';
import { all, get, run, nowIso, hashPassword, verifyPassword, audit } from '../db.mjs';
import { html as h, e } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList, badge, btn, table } from '../ui/components.mjs';
import { verifyRegistration, verifyAssertion, WebAuthnError } from '../webauthn.mjs';
import { passwordPolicyError } from '../security.mjs';
import { createSession, serializeCookie, hashSessionToken, destroyUserSessions } from '../auth.mjs';
import { VERSION } from '../config.mjs';
import { setting } from '../db.mjs';

function originOf(ctx) {
  const host = String(ctx.req.headers.host || setting('server_name', 'localhost')).replace(/[^A-Za-z0-9.:[\]-]/g, '');
  return `${ctx.secure ? 'https' : 'http'}://${host}`;
}

function rpIdForOrigin(origin) {
  try { return new URL(origin).hostname; } catch { return 'localhost'; }
}

function challenge(userId, kind, ctx) {
  const id = crypto.randomBytes(18).toString('base64url');
  const value = crypto.randomBytes(32).toString('base64url');
  run('INSERT INTO webauthn_challenges(id,user_id,kind,challenge,origin,rp_id,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)',
    id, userId, kind, value, originOf(ctx), rpIdForOrigin(originOf(ctx)), new Date(Date.now() + 5 * 60000).toISOString(), nowIso());
  return { id, value };
}

function challengeRow(id, userId, kind) {
  const row = get('SELECT * FROM webauthn_challenges WHERE id = ? AND user_id = ? AND kind = ?', String(id), Number(userId), kind);
  if (!row || row.used_at || new Date(row.expires_at) < new Date()) return null;
  return row;
}

function passkeysFor(userId) {
  return all('SELECT * FROM passkeys WHERE user_id = ? ORDER BY id DESC', Number(userId));
}

function recoveryHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function standalone(title, body) {
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"></head><body class="login-body"><div class="login-wrap single"><div class="login-card">${body}</div></div></body></html>`;
}

export function register(router) {
  router.get('/user/passkeys', (ctx) => {
    const rows = passkeysFor(ctx.user.id);
    const body = h`${card('Passkeys (WebAuthn)', h`
      ${alert('Passkey zastępuje kod TOTP na tym urządzeniu. Klucz prywatny zostaje w systemowym authenticatorze; panel przechowuje tylko klucz publiczny.', 'info')}
      ${rows.length ? table({ columns: [{ label: 'Passkey', render: (row) => h`<span class="cell-strong">${row.label || 'Passkey'}</span>` }, { label: 'Dodany', render: (row) => new Date(row.created_at).toLocaleDateString('pl-PL') }], rows, actions: [{ label: 'Usuń', form: (row) => `/user/passkeys/${row.id}/delete`, icon: 'trash', danger: true, confirm: 'Usunąć ten passkey?' }] }) : alert('Nie masz jeszcze passkey. Dodaj je poniżej.', 'warn')}
      <form method="post" action="/user/passkeys/options" class="oa-form mt-18" data-passkey-register>
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="pk-label">Nazwa urządzenia</label><input id="pk-label" name="label" placeholder="Laptop / telefon" maxlength="80"></div>
          <div class="field"><label class="field-label" for="pk-password">Hasło panelu <span class="req">*</span></label><input id="pk-password" name="password" type="password" required></div>
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Dodaj passkey</button></div>
      </form>
      <div class="small muted mt-12" data-passkey-status role="status"></div>
    `, { sub: 'Bezpieczne logowanie bez wpisywania kodu, oparte na WebAuthn' })}
    ${card('Awaryjne odzyskiwanie dostępu', h`
      ${alert('Jednorazowy link pozwala ustawić nowe hasło i wyłączyć 2FA/passkeys, gdy zgubisz telefon. Link wygasa po 24 godzinach i jest pokazywany tylko raz.', 'warn')}
      <form method="post" action="/user/passkeys/recovery" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="field"><label class="field-label" for="recovery-password">Potwierdź hasło panelu <span class="req">*</span></label><input id="recovery-password" name="password" type="password" required></div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Wygeneruj link awaryjny</button></div>
      </form>
    `, { sub: 'Break-glass dla administratora, resellera i użytkownika' })}
    <script>
    (() => {
      const form = document.querySelector('[data-passkey-register]');
      if (!form || !window.PublicKeyCredential) return;
      const status = document.querySelector('[data-passkey-status]');
      const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
      const unb64 = (value) => Uint8Array.from(atob(String(value).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = form.querySelector('button[type="submit"]');
        if (button) button.disabled = true;
        if (status) status.textContent = 'Oczekiwanie na potwierdzenie passkey…';
        try {
          const csrf = form.querySelector('[name="_csrf"]').value;
          const password = form.querySelector('[name="password"]').value;
          const label = form.querySelector('[name="label"]').value;
          const optionsRes = await fetch('/user/passkeys/options', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ _csrf: csrf, password, label }) });
          const options = await optionsRes.json();
          if (!options.ok) throw new Error(options.error || 'Nie udało się rozpocząć rejestracji');
          const publicKey = options.publicKey;
          publicKey.challenge = unb64(publicKey.challenge);
          publicKey.user.id = unb64(publicKey.user.id);
          publicKey.excludeCredentials = (publicKey.excludeCredentials || []).map((c) => ({ ...c, id: unb64(c.id) }));
          const credential = await navigator.credentials.create({ publicKey });
          if (!credential) throw new Error('Anulowano rejestrację');
          const response = credential.response;
          const payload = {
            challengeId: options.challengeId,
            label,
            credentialId: credential.id,
            clientDataJSON: b64(response.clientDataJSON),
            attestationObject: b64(response.attestationObject),
          };
          const verifyRes = await fetch('/user/passkeys/register', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ _csrf: csrf, ...payload }) });
          const result = await verifyRes.json();
          if (!result.ok) throw new Error(result.error || 'Nie udało się zapisać passkey');
          if (status) status.textContent = 'Passkey dodany. Odświeżanie…';
          window.location.reload();
        } catch (error) {
          if (status) status.textContent = error.message || 'Błąd passkey';
        } finally {
          if (button) button.disabled = false;
        }
      });
    })();
    </script>`;
    return page(ctx, { title: 'Passkeys i odzyskiwanie', subtitle: 'Bezpieczeństwo logowania', body });
  });

  router.post('/user/passkeys/options', (ctx) => {
    if (!ctx.user) return { status: 401, json: { ok: false, error: 'Brak sesji' } };
    const account = get('SELECT * FROM users WHERE id = ?', ctx.user.id);
    if (!account || !verifyPassword(String(ctx.body.password || ''), account.password)) return { status: 403, json: { ok: false, error: 'Nieprawidłowe hasło panelu' } };
    const { id, value } = challenge(ctx.user.id, 'register', ctx);
    const origin = originOf(ctx);
    return {
      json: {
        ok: true,
        challengeId: id,
        publicKey: {
          challenge: value,
          rp: { name: 'OpenAdmin', id: rpIdForOrigin(origin) },
          user: { id: Buffer.from(String(ctx.user.id)).toString('base64url'), name: ctx.user.username, displayName: ctx.user.username },
          pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }, { type: 'public-key', alg: -8 }],
          timeout: 60000,
          attestation: 'none',
          authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
          excludeCredentials: passkeysFor(ctx.user.id).map((row) => ({ type: 'public-key', id: row.credential_id })),
        },
      },
    };
  });

  router.post('/user/passkeys/register', (ctx) => {
    if (!ctx.user) return { status: 401, json: { ok: false, error: 'Brak sesji' } };
    const row = challengeRow(ctx.body.challengeId, ctx.user.id, 'register');
    if (!row) return { status: 400, json: { ok: false, error: 'Wyzwanie wygasło. Spróbuj ponownie.' } };
    try {
      const verified = verifyRegistration({
        attestationObject: ctx.body.attestationObject,
        clientDataJSON: ctx.body.clientDataJSON,
        challenge: row.challenge,
        origin: row.origin,
        expectedRpId: row.rp_id,
      });
      if (get('SELECT id FROM passkeys WHERE credential_id = ?', verified.credentialId)) return { status: 409, json: { ok: false, error: 'Ten passkey jest już zarejestrowany' } };
      run('INSERT INTO passkeys(user_id,credential_id,public_key,alg,sign_count,label,created_at) VALUES(?,?,?,?,?,?,?)',
        ctx.user.id, verified.credentialId, verified.publicKey, verified.alg, verified.signCount, String(ctx.body.label || 'Passkey').slice(0, 80), nowIso());
      run('UPDATE webauthn_challenges SET used_at = ? WHERE id = ?', nowIso(), row.id);
      return { json: { ok: true } };
    } catch (error) {
      return { status: 400, json: { ok: false, error: error instanceof WebAuthnError ? error.message : 'Nieprawidłowy passkey' } };
    }
  });

  router.post('/user/passkeys/:id/delete', (ctx) => {
    const row = get('SELECT * FROM passkeys WHERE id = ? AND user_id = ?', Number(ctx.params.id), ctx.user.id);
    if (row) {
      run('DELETE FROM passkeys WHERE id = ? AND user_id = ?', row.id, ctx.user.id);
      audit(ctx.user.username, ctx.user.level, 'passkey.delete', row.label || String(row.id), ctx.ip);
    }
    return ctx.redirect('/user/passkeys?flash=Passkey%20usuni%C4%99ty');
  });

  router.post('/user/passkeys/recovery', (ctx) => {
    const account = get('SELECT * FROM users WHERE id = ?', ctx.user.id);
    if (!account || !verifyPassword(String(ctx.body.password || ''), account.password)) {
      return ctx.redirect('/user/passkeys?flash=Nieprawid%C5%82owe%20has%C5%82o&type=error');
    }
    const token = crypto.randomBytes(32).toString('base64url');
    run('DELETE FROM access_recovery WHERE user_id = ? AND used_at IS NULL', ctx.user.id);
    run('INSERT INTO access_recovery(user_id,token_hash,expires_at,created_at) VALUES(?,?,?,?)',
      ctx.user.id, recoveryHash(token), new Date(Date.now() + 24 * 3600000).toISOString(), nowIso());
    const url = `${originOf(ctx)}/recover/${token}`;
    const body = h`${card('Link awaryjny gotowy', h`
      ${alert('Zapisz ten link teraz. Po opuszczeniu strony nie będzie można go ponownie wyświetlić.', 'warn')}
      <pre class="code-block">${url}</pre>
      <div class="row"><button class="btn btn-secondary" type="button" data-copy="${url}" data-copy-label="Skopiowano link awaryjny">Kopiuj link</button><a class="btn btn-ghost" href="/user/passkeys">Wróć</a></div>`)}`;
    return page(ctx, { title: 'Awaryjne odzyskiwanie', subtitle: 'Jednorazowy link', body });
  });

  router.get('/recover/:token', (ctx) => {
    const row = get('SELECT * FROM access_recovery WHERE token_hash = ? AND used_at IS NULL', recoveryHash(ctx.params.token));
    if (!row || new Date(row.expires_at) < new Date()) return { status: 404, html: standalone('Link wygasł', '<h1>Link wygasł</h1><p>Poproś administratora o nowy link awaryjny.</p><a class="btn btn-primary" href="/login">Wróć do logowania</a>') };
    return { status: 200, html: standalone('Odzyskiwanie dostępu', h`<h1>Odzyskiwanie dostępu</h1><p class="small muted">Ustaw nowe hasło. Link wyłączy 2FA i usunie passkeys tego konta.</p><form method="post" action="/recover/${encodeURIComponent(ctx.params.token)}" class="oa-form"><div class="field"><label class="field-label" for="recovery-new">Nowe hasło</label><input id="recovery-new" name="password" type="password" minlength="10" required></div><div class="field"><label class="field-label" for="recovery-new2">Powtórz hasło</label><input id="recovery-new2" name="password2" type="password" minlength="10" required></div><div class="form-actions"><button class="btn btn-primary" type="submit">Ustaw hasło i odblokuj konto</button></div></form>`) };
  });

  router.post('/recover/:token', (ctx) => {
    const row = get('SELECT * FROM access_recovery WHERE token_hash = ? AND used_at IS NULL', recoveryHash(ctx.params.token));
    if (!row || new Date(row.expires_at) < new Date()) return { status: 404, html: standalone('Link wygasł', '<h1>Link wygasł</h1><p>Poproś administratora o nowy link awaryjny.</p>') };
    const password = String(ctx.body.password || '');
    if (password !== String(ctx.body.password2 || '')) return { status: 400, html: standalone('Hasła nie są zgodne', '<h1>Hasła nie są zgodne</h1><p>Spróbuj ponownie.</p>') };
    const policy = passwordPolicyError(password);
    if (policy) return { status: 400, html: standalone('Hasło jest zbyt słabe', `<h1>Hasło jest zbyt słabe</h1><p>${e(policy)}</p>`) };
    const user = get('SELECT * FROM users WHERE id = ?', row.user_id);
    if (!user) return { status: 404, html: standalone('Konto nie istnieje', '<h1>Konto nie istnieje</h1>') };
    run('UPDATE users SET password=?, twofa_enabled=0, twofa_secret=NULL, must_change_password=0 WHERE id=?', hashPassword(password), user.id);
    run('DELETE FROM passkeys WHERE user_id = ?', user.id);
    run('DELETE FROM twofa_recovery WHERE user_id = ?', user.id);
    run('DELETE FROM access_recovery WHERE user_id = ?', user.id);
    run('UPDATE access_recovery SET used_at = ? WHERE id = ?', nowIso(), row.id);
    run('DELETE FROM twofa_pending WHERE user_id = ?', user.id);
    run('DELETE FROM webauthn_challenges WHERE user_id = ?', user.id);
    try { destroyUserSessions(user.id); } catch { /* ignore */ }
    try { run("INSERT INTO audit_log(actor, level, action, target, ip, created_at) VALUES(?,?,?,?,?,?)", 'recovery', user.level, 'account.recovery', user.username, ctx.ip, nowIso()); } catch { /* ignore */ }
    return ctx.redirect('/login?error=' + encodeURIComponent('Hasło zostało zmienione. Zaloguj się ponownie.'));
  });

  router.post('/login/passkey/options', (ctx) => {
    const pending = get('SELECT * FROM twofa_pending WHERE token = ? AND expires_at > ?', hashSessionToken(ctx.cookies.OA_2FA || ''), nowIso());
    if (!pending) return { status: 401, json: { ok: false, error: 'Sesja logowania wygasła' } };
    const rows = passkeysFor(pending.user_id);
    if (!rows.length) return { status: 404, json: { ok: false, error: 'Brak passkeys' } };
    const { id, value } = challenge(pending.user_id, 'login', ctx);
    return { json: { ok: true, challengeId: id, publicKey: { challenge: value, timeout: 60000, rpId: rpIdForOrigin(originOf(ctx)), allowCredentials: rows.map((row) => ({ type: 'public-key', id: row.credential_id })), userVerification: 'preferred' } } };
  });

  router.post('/login/passkey/verify', (ctx) => {
    const raw = ctx.cookies.OA_2FA || '';
    const pending = get('SELECT * FROM twofa_pending WHERE token = ? AND expires_at > ?', hashSessionToken(raw), nowIso());
    if (!pending) return { status: 401, json: { ok: false, error: 'Sesja logowania wygasła' } };
    const row = challengeRow(ctx.body.challengeId, pending.user_id, 'login');
    if (!row) return { status: 400, json: { ok: false, error: 'Wyzwanie wygasło. Spróbuj ponownie.' } };
    const credential = get('SELECT * FROM passkeys WHERE user_id = ? AND credential_id = ?', pending.user_id, String(ctx.body.credentialId || ''));
    if (!credential) return { status: 401, json: { ok: false, error: 'Nieznany passkey' } };
    try {
      const verified = verifyAssertion({
        authenticatorData: ctx.body.authenticatorData,
        clientDataJSON: ctx.body.clientDataJSON,
        signature: ctx.body.signature,
        challenge: row.challenge,
        origin: row.origin,
        expectedRpId: row.rp_id,
        publicKey: credential.public_key,
        alg: Number(credential.alg),
        storedSignCount: Number(credential.sign_count) || 0,
      });
      run('UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?', verified.signCount, nowIso(), credential.id);
      run('UPDATE webauthn_challenges SET used_at = ? WHERE id = ?', nowIso(), row.id);
      run('DELETE FROM twofa_pending WHERE token = ?', hashSessionToken(raw));
      const user = get('SELECT * FROM users WHERE id = ?', pending.user_id);
      if (!user) return { status: 401, json: { ok: false, error: 'Konto nie istnieje' } };
      const session = createSession(user, { ip: ctx.ip, ua: ctx.req.headers['user-agent'] });
      ctx.res.setHeader('Set-Cookie', [serializeCookie(session.token, { secure: ctx.secure }), `OA_2FA=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${ctx.secure ? '; Secure' : ''}`]);
      try { run("INSERT INTO audit_log(actor, level, action, target, ip, created_at) VALUES(?,?,?,?,?,?)", user.username, user.level, 'login.passkey', '', ctx.ip, nowIso()); } catch { /* ignore */ }
      return { json: { ok: true, redirect: `/${user.level}` } };
    } catch (error) {
      return { status: 401, json: { ok: false, error: error instanceof WebAuthnError ? error.message : 'Nie udało się zweryfikować passkey' } };
    }
  });
}
