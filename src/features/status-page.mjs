// Public status page plus admin status controls.
import crypto from 'node:crypto';
import { html as h, raw, e, formatDate } from '../util.mjs';
import { setting } from '../db.mjs';
import { maintenanceState } from '../maintenance.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import { statusSummary, statusJson, runStatusCheck, listStatusIncidents, createStatusIncident, resolveStatusIncident, addStatusIncidentUpdate } from '../statuspage.mjs';
import { VERSION } from '../config.mjs';

const A = '/admin/status';

function statusLabel(status) {
  return status === 'ok' ? 'Działa' : status === 'degraded' ? 'Ograniczone' : status === 'down' ? 'Awaria' : 'Brak danych';
}

function publicHtml() {
  const summary = statusSummary();
  const incidents = listStatusIncidents({ limit: 5 });
  const serviceLabels = new Map(summary.map((service) => [service.id, service.label]));
  const maintenance = maintenanceState();
  const maintenancePlanned = !maintenance.enabled && !maintenance.pending ? false : (maintenance.enabled || maintenance.pending);
  const anyDown = summary.some((service) => service.status === 'down');
  const allOk = summary.every((service) => service.status === 'ok');
  const brand = setting('brand_name', 'OpenAdmin');
  const rows = summary.map((service) => h`<div class="status-row">
    <div><strong>${service.label}</strong><span class="small muted">${service.description}</span>${service.daily?.length ? raw(`<div class="uptime-bars" role="img" aria-label="Uptime 30 dni: ${service.uptime === null ? 'brak danych' : `${service.uptime}%`}">${service.daily.map((day) => `<span class="uptime-bar is-${day.state}" title="${day.day}: ${day.uptime === null ? 'brak danych' : `${day.uptime}%`}"></span>`).join('')}</div>`) : ''}</div>
    <div class="status-meta"><span class="badge ${service.status === 'ok' ? 'ok' : service.status === 'down' ? 'danger' : 'muted'}">${statusLabel(service.status)}</span>${service.uptime !== null ? h`<span class="small muted">${service.uptime}% / 30 dni</span>` : ''}${service.avg_latency_ms !== null ? h`<span class="small muted">${service.avg_latency_ms} ms</span>` : ''}</div>
  </div>`).join('');
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Status · ${e(brand)}</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"><link rel="alternate" type="application/rss+xml" title="Status RSS" href="/status.rss"><meta http-equiv="refresh" content="120"></head><body class="login-body"><div class="login-wrap single"><div class="login-card" data-public-status>
    <p class="small muted">${e(brand)} · status usług</p>
    ${maintenancePlanned ? `<div class="alert alert-warn" role="status"><strong>${maintenance.enabled ? 'Prace serwisowe' : 'Zaplanowane prace serwisowe'}:</strong> ${e(maintenance.message)}${maintenance.pending && maintenance.from ? ` (od ${e(maintenance.from)})` : ''}${maintenance.until ? ` (do ${e(maintenance.until)})` : ''}</div>` : ''}
    <h1>${anyDown ? 'Częściowa awaria' : allOk ? 'Wszystkie usługi działają' : 'Stan usług'}</h1>
    <p class="small muted">Ostatnia aktualizacja: ${e(summary.map((service) => service.checked_at).filter(Boolean).sort().at(-1)?.slice(0, 16).replace('T', ' ') || 'brak danych')} UTC. Strona odświeża się co 2 minuty.</p>
    <div class="status-list">${rows}</div>
    ${incidents.length ? `<h2>Incydenty</h2><div class="status-list">${incidents.map((incident) => `<div class="status-row"><div><strong>${e(incident.title)}</strong><span class="small muted">${e(incident.body || '')}</span></div><div class="status-meta"><span class="badge ${incident.active ? 'danger' : 'ok'}">${incident.active ? e(incident.severity) : 'rozwiązany'}</span><span class="small muted">${e(incident.started_at.slice(0, 16).replace('T', ' '))}</span>${incident.affected?.length ? `<span class="small muted">Dotyczy: ${e(incident.affected.map((id) => serviceLabels.get(id) || id).join(', '))}</span>` : ''}${incident.updates?.[0] ? `<span class="small muted">Aktualizacja: ${e(incident.updates[0].message)}</span>` : ''}</div></div>`).join('')}</div>` : ''}
    <p class="small muted mt-18">Status pokazuje tylko dostępność usług, bez danych klientów. <a class="link" href="/status.json">JSON</a> · <a class="link" href="/status.rss">RSS</a></p>
  </div></div></body></html>`;
}

function sendPublic(ctx, type, body) {
  const etag = `"${crypto.createHash('sha256').update(body).digest('hex').slice(0, 24)}"`;
  if (String(ctx.req.headers['if-none-match'] || '') === etag) {
    ctx.res.writeHead(304, { ETag: etag, 'Cache-Control': 'public, max-age=60' });
    ctx.res.end();
    return { handled: true };
  }
  ctx.res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=60', ETag: etag });
  ctx.res.end(body);
  return { handled: true };
}

export function register(router) {
  router.get('/status', (ctx) => sendPublic(ctx, 'text/html; charset=utf-8', publicHtml()));
  router.get('/status.rss', (ctx) => {
    const incidents = listStatusIncidents({ limit: 20 });
    const esc = (value) => String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const maintenance = maintenanceState();
    const maintenanceItem = (maintenance.enabled || maintenance.pending)
      ? `    <item><title>${esc(maintenance.enabled ? 'Prace serwisowe' : 'Zaplanowane prace serwisowe')}</title><description>${esc(maintenance.message)}</description><pubDate>${new Date(maintenance.started_at || maintenance.from || maintenance.until || 0).toUTCString()}</pubDate><guid isPermaLink="false">maintenance-${esc(maintenance.from || 'active')}</guid></item>
`
      : '';
    const items = incidents.flatMap((incident) => {
      const entries = [{ title: incident.title, body: incident.body || '', at: incident.started_at, guid: `incident-${incident.id}` }];
      for (const update of incident.updates || []) entries.push({ title: `${incident.title} — ${update.status}`, body: update.message, at: update.created_at, guid: `incident-${incident.id}-update-${update.id}` });
      return entries.map((entry) => `    <item><title>${esc(entry.title)}</title><description>${esc(entry.body)}</description><pubDate>${new Date(entry.at).toUTCString()}</pubDate><guid isPermaLink="false">${esc(entry.guid)}</guid></item>`);
    }).join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${esc(setting('brand_name', 'OpenAdmin'))} status</title><link>/status</link><description>Incydenty i aktualizacje usług</description>${maintenanceItem}${items}</channel></rss>`;
    return sendPublic(ctx, 'application/rss+xml; charset=utf-8', xml);
  });

  router.get('/status.json', (ctx) => sendPublic(ctx, 'application/json; charset=utf-8', JSON.stringify(statusJson())));

  router.get(A, (ctx) => {
    const summary = statusSummary();
    const body = h`
      ${alert('Publiczna strona /status pokazuje tylko dostępność usług i 30-dniowy uptime. Nie zawiera nazw klientów, domen ani logów.', 'info')}
      ${card('Usługi', table({
        columns: [
          { label: 'Usługa', render: (row) => h`<span class="cell-strong">${row.label}</span><span class="cell-sub">${row.description}</span>` },
          { label: 'Stan', render: (row) => badge(statusLabel(row.status), row.status === 'ok' ? 'ok' : row.status === 'down' ? 'danger' : 'muted') },
          { label: 'Uptime 30 dni', render: (row) => row.uptime === null ? '—' : `${row.uptime}%` },
          { label: 'Średnia latencja', render: (row) => row.avg_latency_ms === null ? '—' : `${row.avg_latency_ms} ms` },
          { label: 'Ostatni test', render: (row) => row.checked_at ? formatDate(row.checked_at, { time: true }) : '—' },
        ],
        rows: summary,
        empty: 'Brak danych.',
      }), { padded: false })}
      ${card('Kontrola', h`<form method="post" action="${A}/check" class="inline"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-primary" type="submit">Sprawdź teraz</button></form>
        <p class="small muted mt-12">Job <code>status.check</code> wykonuje kontrolę co 5 minut. W sandboxie sprawdzany jest panel; usługi systemowe wymagają <code>OA_PROVIDER=linux</code>.</p>`, { sub: `publiczny status: <a class="link" href="/status" target="_blank" rel="noopener">/status</a>` })}
      ${card('Incydenty publiczne', h`<form method="post" action="${A}/incidents" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="inc-title">Tytuł</label><input id="inc-title" name="title" required maxlength="160"></div>
          <div class="field"><label class="field-label" for="inc-sev">Poziom</label><select id="inc-sev" name="severity"><option value="minor">minor</option><option value="major">major</option><option value="critical">critical</option></select></div>
          <div class="field field-full"><span class="field-label">Dotknięte usługi</span><div class="radio-row">${statusSummary().map((service) => h`<label class="check-field"><input type="checkbox" name="affected" value="${service.id}"> <span>${service.label}</span></label>`)}</div></div>
        </div>
        <div class="field"><label class="field-label" for="inc-body">Opis</label><textarea id="inc-body" name="body" rows="2" maxlength="2000"></textarea></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Opublikuj incydent</button></div>
      </form>
      ${listStatusIncidents({ limit: 10 }).length ? table({ columns: [{ label: 'Tytuł', key: 'title' }, { label: 'Poziom', render: (row) => badge(row.severity, row.severity === 'critical' ? 'danger' : row.severity === 'major' ? 'warn' : 'muted') }, { label: 'Stan', render: (row) => badge(row.active ? 'aktywny' : 'rozwiązany', row.active ? 'danger' : 'ok') }, { label: 'Start', render: (row) => formatDate(row.started_at, { time: true }) }], rows: listStatusIncidents({ limit: 10 }), actions: [{ label: 'Rozwiąż', form: (row) => `${A}/incidents/${row.id}/resolve`, icon: 'check' }], empty: 'Brak incydentów.' }) : '<p class="small muted">Brak incydentów.</p>'}
      ${listStatusIncidents({ limit: 10 }).length ? h`<form method="post" action="${A}/incidents/update" class="oa-form mt-12"><input type="hidden" name="_csrf" value="${ctx.csrf}"><div class="form-grid"><div class="field"><label class="field-label" for="inc-update-id">Incydent</label><select id="inc-update-id" name="id">${listStatusIncidents({ limit: 10 }).map((incident) => h`<option value="${incident.id}">#${incident.id} · ${incident.title}</option>`)}</select></div><div class="field"><label class="field-label" for="inc-update-status">Status</label><select id="inc-update-status" name="status"><option value="update">update</option><option value="monitoring">monitoring</option><option value="identified">identified</option><option value="resolved">resolved</option></select></div></div><div class="field"><label class="field-label" for="inc-update-msg">Aktualizacja</label><input id="inc-update-msg" name="message" required maxlength="2000"></div><div class="form-actions"><button class="btn btn-secondary" type="submit">Dodaj aktualizację</button></div></form>` : ''}
      `, { sub: 'Publiczne, bez danych klientów' })}
      ${card('Publiczne endpointy', kvList([['HTML', h`<a class="link" href="/status" target="_blank" rel="noopener">/status</a>`], ['JSON', h`<a class="link" href="/status.json" target="_blank" rel="noopener">/status.json</a>`], ['RSS', h`<a class="link" href="/status.rss" target="_blank" rel="noopener">/status.rss</a>`], ['Cache', '60 s'], ['Zakres', '30 dni, maks. 500 próbek na usługę']]))}
    `;
    return page(ctx, { title: 'Status publiczny', subtitle: 'Dostępność usług i uptime', body, wide: true });
  });

  router.post(`${A}/incidents`, (ctx) => {
    const result = createStatusIncident(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Incydent opublikowany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/incidents/update`, (ctx) => {
    const result = addStatusIncidentUpdate(ctx.body.id, { message: ctx.body.message, status: ctx.body.status }, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Aktualizacja dodana' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/incidents/:id/resolve`, (ctx) => {
    const result = resolveStatusIncident(ctx.params.id, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Incydent rozwiązany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/check`, async (ctx) => {
    const result = await runStatusCheck();
    return ctx.redirect(`${A}?flash=${encodeURIComponent(`Sprawdzono ${result.checks.length} usług`)}`);
  });
}
