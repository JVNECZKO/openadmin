// Admin audit explorer and signed SIEM webhook export.
import { html as h, formatDate } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import {
  auditLatestRows, auditJsonl, auditCsv, exportConfig, saveExportConfig, forwardAuditBatch, testAuditWebhook,
  auditRetentionDays, saveRetentionDays, purgeOldAudit, replayAuditRange, auditReplays,
} from '../auditexport.mjs';

const A = '/admin/audit-export';

function filters(ctx) {
  return {
    since: String(ctx.query.since || ''),
    action: String(ctx.query.action || ''),
    level: String(ctx.query.level || ''),
    q: String(ctx.query.q || ''),
  };
}

export function register(router) {
  router.get(A, (ctx) => {
    const f = filters(ctx);
    const rows = auditLatestRows({ ...f, limit: 200 });
    const config = exportConfig();
    const retention = auditRetentionDays();
    const replays = auditReplays(5);
    const body = h`
      ${alert('Eksport obejmuje zdarzenia audit_log. Webhook jest podpisywany HMAC-SHA256, jeśli ustawisz sekret; odbiorca powinien sprawdzić nagłówek X-OpenAdmin-Signature.', 'info')}
      ${card('Filtry i eksport', h`<form method="get" action="${A}" class="row">
        <input type="date" name="since" value="${f.since}" aria-label="Od daty">
        <input name="action" value="${f.action}" placeholder="akcja, np. login" aria-label="Akcja">
        <select name="level" aria-label="Poziom"><option value="">wszystkie poziomy</option>${['admin', 'reseller', 'user', 'system'].map((level) => h`<option value="${level}" ${f.level === level ? 'selected' : ''}>${level}</option>`)}</select>
        <input name="q" value="${f.q}" placeholder="aktor, cel lub IP" aria-label="Szukaj">
        <button class="btn btn-secondary" type="submit">Filtruj</button>
        <a class="btn btn-ghost" href="${A}">Wyczyść</a>
      </form>
      <div class="row mt-12"><a class="btn btn-secondary btn-sm" href="${A}/download?format=jsonl&since=${encodeURIComponent(f.since)}&action=${encodeURIComponent(f.action)}&level=${encodeURIComponent(f.level)}&q=${encodeURIComponent(f.q)}">Eksport JSONL</a><a class="btn btn-secondary btn-sm" href="${A}/download?format=csv&since=${encodeURIComponent(f.since)}&action=${encodeURIComponent(f.action)}&level=${encodeURIComponent(f.level)}&q=${encodeURIComponent(f.q)}">Eksport CSV</a></div>`, { sub: `${rows.length} najnowszych zdarzeń (maks. 1000 w eksporcie)` })}
      ${card('Zdarzenia', rows.length ? table({
        columns: [
          { label: 'ID', key: 'id' },
          { label: 'Czas', render: (r) => formatDate(r.created_at, { time: true }) },
          { label: 'Aktor', render: (r) => h`<span class="cell-strong">${r.actor}</span><span class="cell-sub">${r.level} · ${r.ip || '—'}</span>` },
          { label: 'Akcja', render: (r) => h`<span class="cell-mono small">${r.action}</span>` },
          { label: 'Cel', render: (r) => h`<span class="small muted">${r.target || '—'}</span>` },
        ],
        rows,
        empty: 'Brak zdarzeń dla filtra.',
      }) : '<p class="small muted">Brak zdarzeń dla wybranego filtra.</p>', { padded: false })}
      ${card('Webhook SIEM', h`<form method="post" action="${A}/config" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="ae-url">URL webhooka</label><input id="ae-url" name="url" type="url" value="${config.url}" placeholder="https://siem.example/ingest"></div>
          <div class="field"><label class="field-label" for="ae-secret">Sekret HMAC</label><input id="ae-secret" name="secret" type="password" placeholder="${config.secret_set ? 'sekret zapisany — wpisz nowy, aby zmienić' : 'opcjonalny sekret'}" autocomplete="new-password"></div>
        </div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="enabled" value="1" ${config.enabled ? 'checked' : ''}> <span>Włącz automatyczną wysyłkę partii przez job audit.forward</span></label></div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="allow_private" value="1" ${config.allow_private ? 'checked' : ''}> <span>Zezwól na prywatny adres SIEM (np. 10.x) — tylko dla zaufanej sieci</span></label></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz webhook</button><button class="btn btn-secondary" type="submit" formaction="${A}/test">Wyślij test</button><button class="btn btn-secondary" type="submit" formaction="${A}/forward">Wyślij teraz</button></div>
      </form>`, { sub: config.enabled ? 'eksport włączony' : 'eksport wyłączony' })}
      ${card('Replay zakresu do SIEM', h`<form method="post" action="${A}/replay" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="replay-from">Od ID</label><input id="replay-from" name="from_id" type="number" min="1" required></div>
          <div class="field"><label class="field-label" for="replay-to">Do ID (maks. 1000)</label><input id="replay-to" name="to_id" type="number" min="1" required></div>
        </div>
        <p class="small muted">Każda partia ma unikalny <code>X-OpenAdmin-Batch</code>; SIEM powinien deduplikować po nim. Replay nie przesuwa kursora eksportu.</p>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Wyślij zakres</button></div>
      </form>`, { sub: config.enabled ? 'Webhook aktywny' : 'Najpierw włącz webhook' })}
      ${card('Retencja audytu', h`<form method="post" action="${A}/retention" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid"><div class="field"><label class="field-label" for="retention-days">Dni retencji</label><input id="retention-days" name="days" type="number" min="7" max="3650" value="${retention}" required></div></div>
        <p class="small muted">Usuwane są tylko zdarzenia starsze niż limit i nie późniejsze niż kursor eksportu. Job <code>audit.retain</code> wykonuje to codziennie.</p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz retencję</button><button class="btn btn-secondary" type="submit" formaction="${A}/retention/purge">Wyczyść teraz</button></div>
      </form>`, { sub: `retencja ${retention} dni` })}
      ${replays.length ? card('Ostatnie replaye', table({
        columns: [
          { label: 'Batch', render: (r) => h`<span class="cell-mono small">${r.batch_id.slice(0, 8)}…</span>` },
          { label: 'Zakres', render: (r) => `${r.from_id}–${r.to_id}` },
          { label: 'Liczba', key: 'count' },
          { label: 'Status', render: (r) => badge(r.status, r.status === 'sent' ? 'ok' : 'danger') },
          { label: 'Czas', render: (r) => formatDate(r.created_at, { time: true }) },
        ],
        rows: replays,
        empty: 'Brak replayów.',
      }), { padded: false }) : ''}
      ${card('Stan eksportu', kvList([['Ostatni kursor', String(ctx.query.cursor || '') || '—'], ['Format', 'NDJSON / JSON Lines'], ['Podpis', config.secret_set ? 'HMAC-SHA256' : 'brak sekretu'], ['Zakres', 'wszystkie zdarzenia audit_log']]))}
    `;
    return page(ctx, { title: 'Audyt i SIEM', subtitle: 'Eksport zdarzeń bezpieczeństwa', body, wide: true });
  });

  router.post(`${A}/retention`, (ctx) => {
    const result = saveRetentionDays(ctx.body.days, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? `Retencja ${result.days} dni zapisana` : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/retention/purge`, (ctx) => {
    const result = purgeOldAudit({ apply: true });
    return ctx.redirect(`${A}?flash=${encodeURIComponent(`Usunięto ${result.deleted} zdarzeń starszych niż ${result.days} dni`)}`);
  });

  router.post(`${A}/replay`, async (ctx) => {
    const result = await replayAuditRange({ fromId: ctx.body.from_id, toId: ctx.body.to_id });
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? `Wysłano ${result.count} zdarzeń (batch ${result.batchId.slice(0, 8)}…)` : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.get(`${A}/download`, (ctx) => {
    const f = filters(ctx);
    const rows = auditLatestRows({ ...f, limit: 1000 }).reverse();
    const format = String(ctx.query.format || 'jsonl').toLowerCase() === 'csv' ? 'csv' : 'jsonl';
    const content = format === 'csv' ? auditCsv(rows) : auditJsonl(rows);
    ctx.res.writeHead(200, {
      'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
      'Content-Disposition': `attachment; filename="openadmin-audit-${new Date().toISOString().slice(0, 10)}.${format}"`,
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(content),
    });
    ctx.res.end(content);
    return { handled: true };
  });

  router.post(`${A}/config`, (ctx) => {
    const result = saveExportConfig(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Webhook zapisany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/test`, async (ctx) => {
    const result = await testAuditWebhook();
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Webhook odpowiedział poprawnie' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/forward`, async (ctx) => {
    const result = await forwardAuditBatch();
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? `Wysłano ${result.count} zdarzeń (kursor ${result.cursor})` : result.error)}${result.ok ? '' : '&type=error'}`);
  });
}
