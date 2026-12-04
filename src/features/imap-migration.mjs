// User IMAP migration with a mapping preview before any copy runs.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { all, get, run, nowIso, audit } from '../db.mjs';
import { html as h, formatDate, formatBytes } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import { planImapMigration, previewImapTransport, migrationArgs } from '../imapmigration.mjs';
import { providerExtras } from '../providers/index.mjs';

const A = '/user/imapsync';

function mailboxes(ctx) {
  return all('SELECT * FROM email_accounts WHERE domain IN (SELECT name FROM domains WHERE user_id = ?) ORDER BY domain, local_part', ctx.user.id);
}

function sourceForm(ctx, values = {}) {
  const boxes = mailboxes(ctx);
  return h`<form method="post" action="${A}/preview" class="oa-form">
    <input type="hidden" name="_csrf" value="${ctx.csrf}">
    <div class="form-grid">
      <div class="field"><label class="field-label" for="imap-host">Host źródłowy</label><input id="imap-host" name="source_host" value="${values.source_host || ''}" placeholder="mail.old-provider.com" required></div>
      <div class="field"><label class="field-label" for="imap-user">Adres źródłowy</label><input id="imap-user" name="source_user" type="email" value="${values.source_user || ''}" placeholder="ja@stary-provider.pl" required></div>
      <div class="field"><label class="field-label" for="imap-dest">Skrzynka docelowa</label><select id="imap-dest" name="destination">${boxes.map((box) => h`<option value="${box.local_part}@${box.domain}">${box.local_part}@${box.domain}</option>`)}</select></div>
    </div>
    ${!boxes.length ? alert('Najpierw utwórz skrzynkę docelową w Poczta → Dodaj pocztę.', 'warn') : ''}
    <p class="small muted">Krok 1 sprawdza mapowanie i TCP/TLS źródła. Kopia zostanie uruchomiona dopiero po potwierdzeniu i podaniu hasła źródłowego.</p>
    <div class="form-actions"><button class="btn btn-primary" type="submit" ${!boxes.length ? 'disabled' : ''}>Pokaż plan migracji</button></div>
  </form>`;
}

function previewBody(ctx, plan, transport) {
  const box = get('SELECT * FROM email_accounts WHERE local_part || char(64) || domain = ?', plan.destination);
  return h`
    ${alert('To tylko podgląd. Żadna wiadomość nie została jeszcze skopiowana.', 'info')}
    ${card('Mapowanie', h`${kvList([
      ['Źródło', `${plan.sourceUser} @ ${plan.sourceHost}`],
      ['Cel', plan.destination],
      ['Skrzynka docelowa', box ? `${box.local_part}@${box.domain} · ${formatBytes(box.used_mb)} / ${box.quota_mb ? formatBytes(box.quota_mb) : 'bez limitu'}` : 'brak'],
      ['Protokół', 'IMAP, TLS na źródle'],
      ['Transport', transport.reachable ? (transport.imaps.ok ? 'IMAPS 993 osiągalny' : 'IMAP 143 osiągalny') : (transport.error || 'brak połączenia')],
    ])}
    ${transport.reachable ? alert(`Banner źródła: ${transport.imaps.banner || transport.imap.banner || 'brak'}`, 'ok') : alert(transport.error || 'Nie można połączyć się ze źródłem. Sprawdź host, firewall i certyfikat TLS.', 'warn')}
    ${transport.note ? h`<p class="small muted mt-12">${transport.note}</p>` : ''}
    `)}
    ${card('Uruchom kopię', h`<form method="post" action="${A}/run" class="oa-form">
      <input type="hidden" name="_csrf" value="${ctx.csrf}">
      <input type="hidden" name="source_host" value="${plan.sourceHost}">
      <input type="hidden" name="source_user" value="${plan.sourceUser}">
      <input type="hidden" name="destination" value="${plan.destination}">
      <div class="field"><label class="field-label" for="imap-pass">Hasło źródłowe</label><input id="imap-pass" name="source_pass" type="password" required autocomplete="off"><p class="field-help">Hasło jest przekazywane tylko do procesu imapsync i nie jest zapisywane w panelu.</p></div>
      <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Skopiować wiadomości z ${plan.sourceUser} do ${plan.destination}?">Uruchom migrację</button><a class="btn btn-ghost" href="${A}">Anuluj</a></div>
    </form>`)}
  `;
}

function history(ctx) {
  const jobs = all('SELECT * FROM imap_jobs WHERE username = ? ORDER BY id DESC LIMIT 20', ctx.user.username);
  return card('Historia migracji', jobs.length ? table({
    columns: [
      { label: 'Źródło', render: (job) => h`<span class="cell-mono small">${job.source_user}@${job.source_host}</span>` },
      { label: 'Cel', render: (job) => h`<span class="cell-mono small">${job.dest}</span>` },
      { label: 'Status', render: (job) => badge(job.status === 'complete' ? 'gotowe' : job.status === 'failed' ? 'błąd' : job.status, job.status === 'complete' ? 'ok' : job.status === 'failed' ? 'danger' : 'brand') },
      { label: 'Szczegóły', render: (job) => h`<span class="small muted">${job.output || '—'}</span>` },
      { label: 'Start', render: (job) => formatDate(job.created_at, { time: true }) },
    ],
    rows: jobs,
    empty: 'Brak migracji.',
  }) : '<p class="small muted">Brak migracji.</p>', { padded: false });
}

export function register(router) {
  router.get(A, (ctx) => {
    const body = h`${card('Migracja IMAP', sourceForm(ctx), { sub: 'Jedna skrzynka na operację; powtórz dla kolejnych adresów' })}${history(ctx)}`;
    return page(ctx, { title: 'Migracja IMAP', subtitle: 'Przenieś pocztę ze starego hostingu', body, wide: true });
  });

  router.post(`${A}/preview`, async (ctx) => {
    const addresses = mailboxes(ctx).map((box) => `${box.local_part}@${box.domain}`);
    const planned = planImapMigration({ sourceHost: ctx.body.source_host, sourceUser: ctx.body.source_user, destination: ctx.body.destination, ownedAddresses: addresses });
    if (!planned.ok) return ctx.redirect(`${A}?flash=${encodeURIComponent(planned.error)}&type=error`);
    const transport = await previewImapTransport(planned.plan.sourceHost);
    return page(ctx, { title: 'Plan migracji IMAP', subtitle: planned.plan.destination, body: previewBody(ctx, planned.plan, transport), wide: true });
  });

  router.post(`${A}/run`, async (ctx) => {
    const addresses = mailboxes(ctx).map((box) => `${box.local_part}@${box.domain}`);
    const planned = planImapMigration({ sourceHost: ctx.body.source_host, sourceUser: ctx.body.source_user, destination: ctx.body.destination, ownedAddresses: addresses });
    if (!planned.ok) return ctx.redirect(`${A}?flash=${encodeURIComponent(planned.error)}&type=error`);
    const transport = await previewImapTransport(planned.plan.sourceHost);
    if (!transport.reachable) return ctx.redirect(`${A}?flash=${encodeURIComponent(transport.error || 'Źródło IMAP jest nieosiągalne')}&type=error`);
    if (!ctx.body.source_pass) return ctx.redirect(`${A}?flash=Podaj%20has%C5%82o%20%C5%BAr%C3%B3d%C5%82a&type=error`);
    const secretDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openadmin-imap-'));
    const passfile = path.join(secretDir, 'source.pass');
    let result;
    try {
      fs.writeFileSync(passfile, String(ctx.body.source_pass), { mode: 0o600 });
      result = providerExtras().runImapsync(migrationArgs(planned.plan, { passwordFile: passfile, ssl: true }));
    } finally {
      fs.rmSync(secretDir, { recursive: true, force: true });
    }
    run('INSERT INTO imap_jobs(username,source_host,source_user,dest,status,output,created_at) VALUES(?,?,?,?,?,?,?)',
      ctx.user.username, planned.plan.sourceHost, planned.plan.sourceUser, planned.plan.destination,
      result.ok ? 'complete' : 'failed', String(result.output || '').slice(0, 800), nowIso());
    audit(ctx.user.username, ctx.user.level, 'imap.migration', planned.plan.destination, ctx.ip);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Migracja zakończona' : `Migracja nie powiodła się: ${result.output || 'brak szczegółów'}`)}${result.ok ? '' : '&type=error'}`);
  });
}
