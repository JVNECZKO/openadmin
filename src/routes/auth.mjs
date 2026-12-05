// Authentication, login/logout, help and public pages.
import { config, VERSION } from '../config.mjs';
import crypto from 'node:crypto';
import { setting, run, audit, get, all, verifyPassword, hashPassword, nowIso } from '../db.mjs';
import { requestPasswordReset, verifyResetToken, consumeResetToken, resetRequestLimited, recordResetAttempt } from '../passwordreset.mjs';
import { verifyTotp } from '../twofa.mjs';
import { login, createSession, destroySession, findUser, checkCsrf, rateLimited, recordFailure } from '../auth.mjs';
import { serializeCookie, clearCookie, hashSessionToken } from '../auth.mjs';
import { passwordPolicyError } from '../security.mjs';
import { openTotp, sealTotp } from '../secrets.mjs';
import { stopImpersonation, resolvePreviewActor, enableImpersonationWrite } from '../secrets.mjs';
import { clearPreviewActorCookie } from '../apps.mjs';
import { renderLogin } from '../ui/layout.mjs';
import { page } from '../ui/respond.mjs';
import { html as h, raw, e, isEmail } from '../util.mjs';
import { card, form, alert, btn, kvList } from '../ui/components.mjs';
import { icon as ic } from '../ui/icons.mjs';
import { oidcConfig, authorizationUrl, completeOidcLogin } from '../oidc.mjs';


function loginBrand(ctx) {
  const owner = String(ctx.query.reseller || ctx.body?.reseller || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{1,64}$/.test(owner)) return null;
  const user = get("SELECT username FROM users WHERE username = ? AND level = 'reseller'", owner);
  if (!user) return null;
  try {
    const raw = JSON.parse(setting(`reseller_brand:${owner}`, '') || 'null');
    if (!raw?.name) return null;
    return { owner, name: String(raw.name), logo: String(raw.logo || '') };
  } catch { return null; }
}

function requestedLocale(ctx) {
  const raw = String(ctx.query.lang || ctx.query.hl || ctx.cookies.oa_lang || '').toLowerCase();
  if (raw.startsWith('pl')) return 'pl';
  if (raw.startsWith('en')) return 'en';
  // Panel sessions are Polish by default; English is an explicit choice via
  // query/cookie so the login screen matches the post-login language.
  return setting('default_language', 'pl') === 'en' ? 'en' : 'pl';
}


function safeInternalNext(value, fallback) {
  const fallbackPath = fallback || '/';
  let candidate = String(value || '');
  if (!candidate || /[\\\x00-\x1f\x7f]/.test(candidate) || /%(?:2f|5c|00)/i.test(candidate)) return fallbackPath;
  for (let i = 0; i < 3; i++) {
    let next;
    try { next = decodeURIComponent(candidate); } catch { return fallbackPath; }
    if (next === candidate) break;
    if (/[\\\x00-\x1f\x7f]/.test(next) || /%(?:2f|5c|00)/i.test(next)) return fallbackPath;
    candidate = next;
  }
  let parsed;
  try { parsed = new URL(candidate, 'https://panel.invalid'); } catch { return fallbackPath; }
  if (parsed.origin !== 'https://panel.invalid') return fallbackPath;
  if (!parsed.pathname.startsWith('/') || parsed.pathname.startsWith('//')) return fallbackPath;
  return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

export function registerAuthRoutes(router) {
  router.get('/', (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    return ctx.redirect('/' + ctx.user.level);
  });

  router.get('/login', (ctx) => {
    if (ctx.user) return ctx.redirect('/' + ctx.user.level);
    const next = ctx.query.next ? decodeURIComponent(ctx.query.next) : '';
    const locale = requestedLocale(ctx);
    if (ctx.query.lang || ctx.query.hl) ctx.res.setHeader('Set-Cookie', `oa_lang=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${ctx.secure ? '; Secure' : ''}`);
    const brand = loginBrand(ctx);
    const markup = renderLogin({
      locale, brand, reseller: brand?.owner || '',
      csrf: ctx.session?.csrf || '',
      serverName: setting('server_name', config.defaults.serverName),
      demo: config.demo || setting('demo_mode') === '1',
      message: next,
      notice: ctx.query.expired ? 'Your session expired. Please sign in again.' : '',
      error: ctx.query.error || '',
      ssoUrl: oidcConfig().enabled ? `/login/oidc${next ? `?next=${encodeURIComponent(next)}` : ''}` : '',
    });
    return { status: 200, html: markup };
  });

  router.post('/login', (ctx) => {
    const { username = '', password = '', redirect: next = '' } = ctx.body;
    const result = login(String(username).trim(), String(password), { ip: ctx.ip, ua: ctx.req.headers['user-agent'] });
    if (!result.ok) {
      const failedBrand = loginBrand(ctx);
      const markup = renderLogin({
        csrf: '', brand: failedBrand, reseller: failedBrand?.owner || '', serverName: setting('server_name', config.defaults.serverName),
        demo: config.demo || setting('demo_mode') === '1', error: result.error, message: String(next),
        locale: requestedLocale(ctx),
        ssoUrl: oidcConfig().enabled ? '/login/oidc' : '',
      });
      return { status: 401, html: markup };
    }
    const hasPasskeys = Number(get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', result.user.id)?.n || 0) > 0;
    if (result.user.twofa_enabled || hasPasskeys) {
      const pending = crypto.randomBytes(24).toString('hex');
      run('INSERT INTO twofa_pending(token, user_id, expires_at) VALUES(?,?,?)', hashSessionToken(pending), result.user.id,
        new Date(Date.now() + 5 * 60 * 1000).toISOString());
      ctx.res.setHeader('Set-Cookie', `OA_2FA=${pending}; Path=/; HttpOnly; SameSite=Strict; Max-Age=300${ctx.secure ? '; Secure' : ''}`);
      return ctx.redirect('/login/2fa');
    }
    const s = createSession(result.user, { ip: ctx.ip, ua: ctx.req.headers['user-agent'] });
    audit(result.user.username, result.user.level, 'login', '', ctx.ip);
    ctx.res.setHeader('Set-Cookie', serializeCookie(s.token, { secure: ctx.secure }));
    let target = '/' + result.user.level;
    if (next) target = safeInternalNext(next, target);
    if (result.user.level === 'admin' && config.provider === 'linux' && setting('setup_complete', '0') !== '1') target = '/admin/setup';
    else if (result.user.must_change_password) target = '/user/password?force=1';
    return ctx.redirect(target);
  });

  const twofaPage = (error = '', locale = 'pl', hasPasskeys = false) => {
    const pl = locale === 'pl';
    return h`<!DOCTYPE html><html lang="${pl ? 'pl' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${pl ? 'Weryfikacja dwuetapowa' : 'Two-factor authentication'} · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"><script src="/assets/i18n.js?v=${VERSION}" defer></script></head>
<body class="login-body"><div class="wm-login"><div class="wm-login-card">
  <h1>${pl ? 'Weryfikacja dwuetapowa' : 'Two-factor authentication'}</h1>
  <p class="small muted">${pl ? 'Wpisz 6-cyfrowy kod z aplikacji authenticator lub kod odzyskiwania.' : 'Enter the 6-digit code from your authenticator app, or a recovery code.'}</p>
  ${error ? h`<div class="alert alert-danger">${error}</div>` : ''}
  ${hasPasskeys ? h`<button class="btn btn-secondary btn-block" type="button" id="loginPasskey">${pl ? 'Zaloguj passkey' : 'Sign in with passkey'}</button><p class="small muted" data-passkey-status role="status"></p>` : ''}
  <form method="post" action="/login/2fa" class="oa-form">
    <div class="field"><label class="field-label">${pl ? 'Kod uwierzytelniający' : 'Authentication code'}</label><input name="code" autocomplete="one-time-code" inputmode="numeric" required autofocus placeholder="123456"></div>
    <div class="form-actions"><button class="btn btn-primary btn-block" type="submit">${pl ? 'Zweryfikuj' : 'Verify'}</button></div>
  </form>
  ${hasPasskeys ? h`<script>
  (() => {
    const button = document.getElementById('loginPasskey');
    const status = document.querySelector('[data-passkey-status]');
    if (!button || !window.PublicKeyCredential) return;
    const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const unb64 = (value) => Uint8Array.from(atob(String(value).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    button.addEventListener('click', async () => {
      button.disabled = true;
      if (status) status.textContent = 'Oczekiwanie na passkey…';
      try {
        const optionsRes = await fetch('/login/passkey/options', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' });
        const options = await optionsRes.json();
        if (!options.ok) throw new Error(options.error || 'Nie udało się rozpocząć logowania');
        const publicKey = options.publicKey;
        publicKey.challenge = unb64(publicKey.challenge);
        publicKey.allowCredentials = (publicKey.allowCredentials || []).map((c) => ({ ...c, id: unb64(c.id) }));
        const credential = await navigator.credentials.get({ publicKey });
        if (!credential) throw new Error('Anulowano logowanie');
        const r = credential.response;
        const verifyRes = await fetch('/login/passkey/verify', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ challengeId: options.challengeId, credentialId: credential.id, authenticatorData: b64(r.authenticatorData), clientDataJSON: b64(r.clientDataJSON), signature: b64(r.signature), userHandle: r.userHandle ? b64(r.userHandle) : null }) });
        const result = await verifyRes.json();
        if (!result.ok) throw new Error(result.error || 'Passkey odrzucony');
        window.location.href = result.redirect || '/';
      } catch (error) {
        if (status) status.textContent = error.message || 'Błąd passkey';
      } finally { button.disabled = false; }
    });
  })();
  </script>` : ''}
  <p class="small muted mt-18"><a class="link" href="/login">${pl ? 'Wróć do logowania' : 'Back to sign in'}</a></p>
</div></div></body></html>`;
  };

  router.get('/login/oidc', async (ctx) => {
    if (rateLimited('oidc', ctx.ip)) return ctx.redirect('/login?error=' + encodeURIComponent('Zbyt wiele prób logowania SSO — spróbuj później'));
    if (!oidcConfig().enabled) return ctx.redirect('/login?error=' + encodeURIComponent('SSO nie jest włączone'));
    try {
      const origin = `${ctx.secure ? 'https' : 'http'}://${ctx.req.headers.host || 'localhost'}`;
      const next = safeInternalNext(ctx.query.next, '/');
      const url = await authorizationUrl({ returnTo: next, origin });
      if (!url) return ctx.redirect('/login?error=' + encodeURIComponent('SSO nie jest skonfigurowane'));
      return ctx.redirect(url);
    } catch (error) {
      recordFailure('oidc', ctx.ip);
      return ctx.redirect('/login?error=' + encodeURIComponent(`SSO: ${error.message}`));
    }
  });

  router.get('/login/oidc/callback', async (ctx) => {
    if (rateLimited('oidc', ctx.ip)) return ctx.redirect('/login?error=' + encodeURIComponent('Zbyt wiele prób logowania SSO — spróbuj później'));
    let result;
    try { result = await completeOidcLogin({ code: ctx.query.code, state: ctx.query.state }); }
    catch (error) { result = { ok: false, error: error.message }; }
    if (!result.ok) {
      recordFailure('oidc', ctx.ip);
      return ctx.redirect('/login?error=' + encodeURIComponent(result.error || 'Logowanie SSO nie powiodło się'));
    }
    const hasPasskeys = Number(get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', result.user.id)?.n || 0) > 0;
    if (result.user.twofa_enabled || hasPasskeys) {
      const pending = crypto.randomBytes(24).toString('hex');
      run('INSERT INTO twofa_pending(token,user_id,expires_at) VALUES(?,?,?)', hashSessionToken(pending), result.user.id, new Date(Date.now() + 5 * 60000).toISOString());
      ctx.res.setHeader('Set-Cookie', `OA_2FA=${pending}; Path=/; HttpOnly; SameSite=Strict; Max-Age=300${ctx.secure ? '; Secure' : ''}`);
      return ctx.redirect('/login/2fa');
    }
    const session = createSession(result.user, { ip: ctx.ip, ua: ctx.req.headers['user-agent'] });
    audit(result.user.username, result.user.level, 'login.oidc', result.claims?.iss || '', ctx.ip);
    ctx.res.setHeader('Set-Cookie', serializeCookie(session.token, { secure: ctx.secure }));
    return ctx.redirect(safeInternalNext(result.redirect, '/' + result.user.level));
  });

  router.get('/login/2fa', (ctx) => {
    run("DELETE FROM twofa_pending WHERE expires_at < ?", nowIso());
    const pending = ctx.cookies.OA_2FA;
    const pendingHash = pending ? hashSessionToken(pending) : '';
    const row = pendingHash ? get('SELECT * FROM twofa_pending WHERE token = ?', pendingHash) : null;
    if (!row || new Date(row.expires_at) < new Date()) return ctx.redirect('/login?error=' + encodeURIComponent('Two-factor session expired'));
    return { status: 200, html: twofaPage('', requestedLocale(ctx), Number(get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', row.user_id)?.n || 0) > 0) };
  });

  router.post('/login/2fa', (ctx) => {
    const pending = ctx.cookies.OA_2FA;
    const pendingHash = pending ? hashSessionToken(pending) : '';
    const row = pendingHash ? get('SELECT * FROM twofa_pending WHERE token = ?', pendingHash) : null;
    if (!row || new Date(row.expires_at) < new Date()) return ctx.redirect('/login?error=' + encodeURIComponent('Two-factor session expired'));
    const user = get('SELECT * FROM users WHERE id = ?', row.user_id);
    const code = String(ctx.body.code || '').replace(/\s/g, '');
    let ok = user?.twofa_secret ? verifyTotp(openTotp(user.twofa_secret), code) : false;
    if (ok && user?.twofa_secret && !String(user.twofa_secret).startsWith('v1:')) run('UPDATE users SET twofa_secret = ? WHERE id = ?', sealTotp(openTotp(user.twofa_secret)), user.id);
    if (!ok && user) {
      const codes = all('SELECT * FROM twofa_recovery WHERE user_id = ? AND used_at IS NULL', user.id);
      for (const c of codes) {
        if (verifyPassword(code, c.code_hash)) {
          run('UPDATE twofa_recovery SET used_at = ? WHERE id = ?', nowIso(), c.id);
          ok = true;
          break;
        }
      }
    }
    if (!ok) {
      run('UPDATE twofa_pending SET attempts = attempts + 1 WHERE token = ?', pendingHash);
      const after = get('SELECT * FROM twofa_pending WHERE token = ?', pendingHash);
      if (!after || after.attempts >= 5) {
        run('DELETE FROM twofa_pending WHERE token = ?', pendingHash);
        ctx.res.setHeader('Set-Cookie', `OA_2FA=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${ctx.secure ? '; Secure' : ''}`);
        return ctx.redirect('/login?error=' + encodeURIComponent('Too many invalid codes. Sign in again.'));
      }
      return { status: 401, html: twofaPage('Invalid authentication code.', requestedLocale(ctx), Number(get('SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', user.id)?.n || 0) > 0) };
    }
    run('DELETE FROM twofa_pending WHERE token = ?', pendingHash);
    const s = createSession(user, { ip: ctx.ip, ua: ctx.req.headers['user-agent'] });
    audit(user.username, user.level, 'login.2fa', '', ctx.ip);
    ctx.res.setHeader('Set-Cookie', [serializeCookie(s.token, { secure: ctx.secure }), `OA_2FA=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${ctx.secure ? '; Secure' : ''}`]);
    return ctx.redirect('/' + user.level);
  });

  // SEC-018: logout is a state-changing operation and must never run on GET.
  // The sidebar form posts here with the session CSRF token; the server-wide
  // POST+CSRF gate rejects cross-site submissions before this handler.
  router.get('/logout', (ctx) => {
    ctx.res.setHeader('Allow', 'POST');
    return { status: 405, raw: 'Use POST /logout with a CSRF token', type: 'text' };
  });

  router.post('/impersonation/write', (ctx) => {
    const token = ctx.cookies['OA_SESSION'];
    const result = enableImpersonationWrite(token, { ip: ctx.ip });
    if (!result.ok) return ctx.redirect('/login?expired=1');
    return ctx.redirect(`/${ctx.user?.level || 'user'}?flash=${encodeURIComponent(`Tryb zapisu dla ${result.subject}`)}`);
  });

  router.post('/logout', (ctx) => {
    const token = ctx.cookies['OA_SESSION'];
    if (token) {
      const stopped = stopImpersonation(token, { ip: ctx.ip });
      if (stopped.ok) {
        const actor = resolvePreviewActor(ctx.cookies['OA_PREVIEW_ACTOR'], stopped.actorId);
        if (actor) {
          ctx.res.setHeader('Set-Cookie', [
            serializeCookie(actor.token, { secure: ctx.secure }),
            clearPreviewActorCookie({ secure: ctx.secure }),
          ]);
          return ctx.redirect(`/admin?flash=${encodeURIComponent(`Zakończono podgląd konta ${stopped.subject}`)}`);
        }
        destroySession(token);
        ctx.res.setHeader('Set-Cookie', [clearCookie(), clearPreviewActorCookie({ secure: ctx.secure })]);
        return ctx.redirect('/login?expired=1');
      }
      destroySession(token);
    }
    if (ctx.user) audit(ctx.user.username, ctx.user.level, 'logout', '', ctx.ip);
    ctx.res.setHeader('Set-Cookie', clearCookie());
    return ctx.redirect('/login');
  });

  router.get('/login/account-disabled', (ctx) => {
    const body = h`<div class="login-card u-s114">
      ${card('Account disabled', h`
        ${alert('This account has been suspended by an administrator or reseller. Websites, email and FTP access are offline until it is restored.', 'danger')}
        <p class="small muted">If you believe this is a mistake, contact your hosting provider and quote your username.</p>
        <div class="row mt-18"><a class="btn btn-secondary" href="/login">Back to sign in</a></div>`)}
    </div>`;
    return { status: 403, html: h`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Account disabled · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"><script src="/assets/i18n.js?v=${VERSION}" defer></script></head><body class="login-body">${body}</body></html>` };
  });

  router.get('/login/license-expired', (ctx) => {
    const body = h`<div class="login-card u-s115">
      ${card('No license required', h`
        ${alert('OpenAdmin has no license expiry. This page exists for compatibility with DirectAdmin redirects, but the Community Edition is free forever with unlimited accounts.', 'ok')}
        ${kvList([['Edition', 'Community'], ['Expires', 'Never'], ['Accounts', 'Unlimited'], ['Cost', '€0.00']], { cols: 1 })}
        <div class="row mt-18"><a class="btn btn-primary" href="/login">Continue to sign in</a></div>`)}
    </div>`;
    return { status: 200, html: h`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>License · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"><script src="/assets/i18n.js?v=${VERSION}" defer></script></head><body class="login-body">${body}</body></html>` };
  });

  router.get('/login/lost-password', (ctx) => ctx.redirect('/lost-password'));

  router.get('/lost-password', (ctx) => {
    const body = h`<div class="login-card u-s116">
      ${card('Reset your password', h`
        ${alert('For security, password resets are handled by your administrator or reseller. Ask them to issue a new password from the panel, or run <code>openadmin passwd &lt;username&gt;</code> on the server.', 'info')}
        <form method="post" action="/lost-password" class="oa-form">
          <div class="form-grid">
            <div class="field field-full"><label class="field-label" for="lu">Username or email</label>
              <input id="lu" name="account" type="text" placeholder="your-username" required></div>
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Send reset request</button>
          <a class="btn btn-ghost" href="/login">Back to sign in</a></div>
        </form>`, { sub: 'Request a password reset from your provider' })}
    </div>`;
    return { status: 200, html: h`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reset password · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"><script src="/assets/i18n.js?v=${VERSION}" defer></script></head><body class="login-body">${body}</body></html>` };
  });

  const resetPage = (token, error = '') => h`<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ustaw nowe hasło · OpenAdmin</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"><script src="/assets/i18n.js?v=${VERSION}" defer></script></head><body class="login-body"><div class="login-wrap single"><div class="login-card">
    <h1>Ustaw nowe hasło</h1>
    ${error ? h`<div class="alert alert-danger">${error}</div>` : ''}
    <form method="post" action="/reset-password" class="oa-form">
      <input type="hidden" name="token" value="${token}">
      <div class="field"><label class="field-label">Nowe hasło</label><input name="password" type="password" minlength="8" required autofocus autocomplete="new-password"></div>
      <div class="field"><label class="field-label">Powtórz hasło</label><input name="password2" type="password" minlength="8" required autocomplete="new-password"></div>
      <div class="form-actions"><button class="btn btn-primary btn-block" type="submit">Zapisz hasło</button></div>
    </form>
  </div></div></body></html>`;

  const resetCookie = (value, maxAge = 3600, secure = false) => `OA_RESET=${encodeURIComponent(value)}; Path=/reset-password; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;

  router.get('/reset-password', (ctx) => {
    const queryToken = String(ctx.query.token || '');
    if (queryToken) {
      const row = verifyResetToken(queryToken);
      if (!row) return { status: 400, html: resetPage('', 'Link wygasł lub jest nieprawidłowy. Poproś o nowy.') };
      // Exchange the URL token for a scoped HttpOnly cookie and remove it from
      // the address bar/history before rendering any content.
      ctx.res.setHeader('Set-Cookie', resetCookie(queryToken, 3600, ctx.secure));
      ctx.res.setHeader('Referrer-Policy', 'no-referrer');
      return ctx.redirect('/reset-password');
    }
    const token = String(ctx.cookies.OA_RESET || '');
    const row = verifyResetToken(token);
    if (!row) return { status: 400, html: resetPage('', 'Link wygasł lub jest nieprawidłowy. Poproś o nowy.') };
    return { status: 200, html: resetPage(token) };
  });

  router.post('/reset-password', (ctx) => {
    const token = String(ctx.cookies.OA_RESET || ctx.body.token || '');
    const row = verifyResetToken(token);
    if (!row) return { status: 400, html: resetPage('', 'Link wygasł lub jest nieprawidłowy. Poproś o nowy.') };
    const password = String(ctx.body.password || '');
    const policyError = passwordPolicyError(password);
    if (policyError) return { status: 400, html: resetPage(token, policyError) };
    if (password !== String(ctx.body.password2 || '')) return { status: 400, html: resetPage(token, 'Hasła nie są identyczne.') };
    const user = get('SELECT * FROM users WHERE id = ?', row.user_id);
    if (!user) return { status: 400, html: resetPage('', 'Konto nie istnieje.') };
    run('UPDATE users SET password = ?, must_change_password = 0 WHERE id = ?', hashPassword(password), user.id);
    consumeResetToken(row);
    run('DELETE FROM sessions WHERE user_id = ?', user.id);
    audit(user.username, user.level, 'password.reset.email', '', ctx.ip);
    ctx.res.setHeader('Set-Cookie', resetCookie('', 0, ctx.secure));
    return ctx.redirect('/login?error=' + encodeURIComponent('Hasło zostało zmienione. Zaloguj się.'));
  });

  router.post('/lost-password', (ctx) => {
    const account = String(ctx.body.account || '').trim();
    const user = findUser(account) || get('SELECT * FROM users WHERE email = ?', account);
    const limited = resetRequestLimited(ctx.ip, user?.id || 0);
    if (!limited) recordResetAttempt(ctx.ip);
    if (user && !limited) {
      const sent = requestPasswordReset(user, { ip: ctx.ip });
      if (!sent.ok && sent.reason === 'no-mta') {
        const existing = get("SELECT id FROM tickets WHERE user_id = ? AND subject = 'Password reset requested' AND status = 'open'", user.id);
        if (!existing) {
          run(`INSERT INTO tickets(user_id, username, subject, department, priority, status, created_at, updated_at)
               VALUES(?,?,?,?,?,?,?,?)`, user.id, user.username, 'Password reset requested', 'support', 'high', 'open', nowIso(), nowIso());
        }
      } else if (sent.ok) {
        audit(user.username, user.level, 'password.reset.request', '', ctx.ip);
      }
    }
    return ctx.redirect('/login?error=' + encodeURIComponent('Jeśli konto istnieje, wysłaliśmy link do resetu hasła.'));
  });

  router.get('/help', (ctx) => {
    if (!ctx.user) return ctx.redirect('/login?next=%2Fhelp');
    const pl = (ctx.user?.language || 'pl') !== 'en';
    const L = (en, polish) => pl ? polish : en;
    const body = h`<div class="grid grid-2">
      ${card(L('Getting started', 'Pierwsze kroki'), h`<ol class="doc-list">
        <li>${L('Sign in with your panel account. Use the role switch in the top bar to open the Admin, Reseller or User view.', 'Zaloguj się kontem panelu. Przełącznikiem w górnym pasku otwórz widok Administratora, Resellera lub Użytkownika.')}</li>
        <li>${L('Create a package under Admin → User packages to define domains, e-mail, disk and bandwidth limits.', 'Utwórz pakiet w Administrator → Pakiety użytkowników, aby określić limity domen, poczty, dysku i transferu.')}</li>
        <li>${L('Create a customer in Reseller → Create user or Admin → Create user. The home directory and primary domain are provisioned automatically.', 'Utwórz klienta w Reseller → Utwórz użytkownika lub Administrator → Utwórz użytkownika. Katalog domowy i domena główna powstaną automatycznie.')}</li>
        <li>${L('Point DNS at the server, then issue a certificate under SSL/TLS certificates.', 'Skonfiguruj DNS na serwer, następnie wystaw certyfikat w Certyfikaty SSL/TLS.')}</li>
      </ol>`)}
      ${card(L('Compatibility', 'Zgodność'), h`<p class="small muted">${L('OpenAdmin implements the DirectAdmin command surface: /CMD_API_* endpoints, the error=0 response convention and the three-level permission model. See the OpenAPI document for the REST API.', 'OpenAdmin obsługuje powierzchnię poleceń DirectAdmin: endpointy /CMD_API_*, konwencję odpowiedzi error=0 i trójpoziomowy model uprawnień. Dokument OpenAPI opisuje REST API.')} <a href="/api/v1/openapi.json">${L('the OpenAPI document', 'Dokument OpenAPI')}</a>.</p>
        ${kvList([[L('Panel port', 'Port panelu'), String(config.port)], [L('API auth', 'Uwierzytelnianie API'), 'HTTP Basic'], [L('Response format', 'Format odpowiedzi'), 'URL-encoded / JSON'], [L('License', 'Licencja'), 'AGPL-3.0, unlimited']])}`)}
    </div>
    ${card(L('Keyboard shortcuts', 'Skróty klawiszowe'), h`${kvList([[L('Command palette', 'Paleta poleceń'), '⌘K / Ctrl+K'], [L('Close dialogs', 'Zamknij okna'), 'Esc'], [L('Navigate results', 'Nawiguj po wynikach'), '↑ / ↓'], [L('Open result', 'Otwórz wynik'), 'Enter']])}`)}`;
    return page(ctx, { title: L('Documentation', 'Dokumentacja'), subtitle: L('OpenAdmin help and reference', 'Pomoc i dokumentacja OpenAdmin'), body });
  });

  // SEC-018: skin preference is stored state; mutations must use POST + CSRF.
  router.get('/switch-skin', (ctx) => {
    ctx.res.setHeader('Allow', 'POST');
    return { status: 405, raw: 'Use POST /switch-skin with a CSRF token', type: 'text' };
  });

  router.post('/switch-skin', (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    if (!checkCsrf(ctx.session, ctx.body._csrf || ctx.req.headers['x-csrf-token'])) {
      return { status: 403, raw: 'Invalid security token', type: 'text' };
    }
    const skin = ctx.body.skin === 'enhanced' ? 'enhanced' : 'evolution';
    run('UPDATE users SET skin = ? WHERE id = ?', skin, ctx.user.id);
    audit(ctx.user.username, ctx.user.level, 'skin.switch', skin, ctx.ip);
    return ctx.redirect(ctx.req.headers.referer ? new URL(ctx.req.headers.referer).pathname : '/' + ctx.user.level);
  });

  router.get('/switch-level', (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    const target = ['user', 'reseller', 'admin'].includes(String(ctx.query.level)) ? ctx.query.level : 'user';
    const allowed = target === 'user' || (target === 'reseller' && ctx.user.level !== 'user') || (target === 'admin' && ctx.user.level === 'admin');
    return ctx.redirect(allowed ? '/' + target : '/' + ctx.user.level);
  });

  // Simple public status endpoint used by installers.
  // SEC-016: public installer probe, no build/version fingerprint.
  router.get('/version', () => ({ json: { ok: true, product: 'OpenAdmin', edition: 'Community' } }));
}

export function docList(items) {
  return h`<ol class="doc-list">${items.map((i) => h`<li>${i}</li>`)}</ol>`;
}
void e; void isEmail; void btn; void ic; void raw; void ic;
