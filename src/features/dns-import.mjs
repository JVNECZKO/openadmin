// Admin DNS zone import with a mandatory preview/diff before applying.
import crypto from 'node:crypto';
import { all, get, run, nowIso, audit } from '../db.mjs';
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert } from '../ui/components.mjs';
import { rebuildZone } from '../dns.mjs';
import { apply } from '../apply.mjs';
import { parseBindRecords, fetchCloudflareRecords, recordsFromRoute53, diffRecords } from '../dnsimport.mjs';

const A = '/admin/dns-import';

function statusRow(row) {
  const map = { same: ['bez zmian', 'muted'], added: ['dodany', 'ok'], changed: ['zmieniony', 'warn'], removed: ['usunięty', 'danger'] };
  return badge(map[row.status][0], map[row.status][1]);
}

function recordsText(records) {
  return records.map((record) => `${record.value}${record.priority !== null && record.priority !== undefined ? ` (priorytet ${record.priority})` : ''}`).join('; ');
}

export function register(router) {
  router.get(A, (ctx) => {
    const domains = all('SELECT id, name FROM domains ORDER BY name');
    const body = h`
      ${alert('Najpierw porównaj strefy. Import domyślnie dodaje i aktualizuje rekordy, ale nie usuwa brakujących — usunięcie wymaga osobnego zaznaczenia.', 'info')}
      ${card('Import strefy DNS', h`<form method="post" action="${A}/preview" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="dns-domain">Domena w panelu</label><select id="dns-domain" name="domain_id">${domains.map((domain) => h`<option value="${domain.id}">${domain.name}</option>`)}</select></div>
          <div class="field"><label class="field-label" for="dns-source">Źródło</label><select id="dns-source" name="source"><option value="bind">Plik strefy BIND (tekst)</option><option value="cloudflare">Cloudflare API</option><option value="route53">Route53 JSON (list-resource-record-sets)</option></select></div>
        </div>
        <div class="field"><label class="field-label" for="dns-bind">Strefa BIND — wklej zawartość pliku</label><textarea id="dns-bind" name="zone_text" rows="10" class="code-block" placeholder="example.com. 3600 IN SOA ...&#10;@ 3600 IN A 192.0.2.10&#10;@ 3600 IN MX 10 mail.example.com."></textarea></div>
        <div class="form-grid">
          <div class="field"><label class="field-label" for="dns-token">Token Cloudflare</label><input id="dns-token" name="token" type="password" autocomplete="off" placeholder="Bearer token z uprawnieniem Zone.DNS.Read"></div>
          <div class="field"><label class="field-label" for="dns-zone-id">Zone ID (opcjonalnie)</label><input id="dns-zone-id" name="zone_id" placeholder="wykrywany po nazwie domeny"></div>
        </div>
        <div class="field"><label class="field-label" for="dns-route53">Route53 JSON</label><textarea id="dns-route53" name="route53_json" rows="8" class="code-block" placeholder='{"ResourceRecordSets":[...]}'></textarea></div>
        <p class="small muted">Cloudflare pobiera maksymalnie 1000 rekordów. Route53 obsługuje eksport JSON; aliasy Route53 są pomijane.</p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Pokaż diff — bez zmian</button></div>
      </form>`, { sub: 'BIND, Cloudflare i Route53 JSON' })}`;
    return page(ctx, { title: 'Import strefy DNS', subtitle: 'Diff przed zmianą strefy', body, wide: true });
  });

  router.post(`${A}/preview`, async (ctx) => {
    const domain = get('SELECT * FROM domains WHERE id = ?', Number(ctx.body.domain_id));
    if (!domain) return ctx.redirect(`${A}?flash=Nie%20znaleziono%20domeny&type=error`);
    const source = ['bind', 'cloudflare', 'route53'].includes(ctx.body.source) ? ctx.body.source : 'bind';
    let desired = [];
    try {
      if (source === 'bind') {
        desired = parseBindRecords(ctx.body.zone_text, domain.name);
      } else if (source === 'cloudflare') {
        desired = await fetchCloudflareRecords({ token: ctx.body.token, domain: domain.name, zoneId: ctx.body.zone_id });
      } else {
        let json;
        try { json = JSON.parse(String(ctx.body.route53_json || '')); } catch { return ctx.redirect(`${A}?flash=Route53%20JSON%20jest%20nieprawid%C5%82owy&type=error`); }
        desired = recordsFromRoute53(json, domain.name);
      }
    } catch (error) {
      return ctx.redirect(`${A}?flash=${encodeURIComponent(error.message || 'Nie udało się odczytać strefy')}&type=error`);
    }
    if (!desired.length) return ctx.redirect(`${A}?flash=Nie%20znaleziono%20obs%C5%82ugiwanych%20rekord%C3%B3w&type=error`);
    const existing = all('SELECT name,type,value,priority,ttl FROM dns_records WHERE domain_id = ? ORDER BY id', domain.id);
    const diff = diffRecords(existing, desired);
    const planId = crypto.randomBytes(18).toString('base64url');
    run('INSERT INTO dns_import_plans(id,actor,domain_id,source,plan,created_at,expires_at) VALUES(?,?,?,?,?,?,?)',
      planId, ctx.user.username, domain.id, source, JSON.stringify({ desired, diff }), nowIso(), new Date(Date.now() + 30 * 60000).toISOString());
    const body = h`
      ${alert(`Diff dla ${domain.name}: ${diff.counts.added} nowych, ${diff.counts.changed} zmienionych, ${diff.counts.removed} brakujących, ${diff.counts.same} bez zmian.`, 'info')}
      ${card('Różnice strefy', table({
        columns: [
          { label: 'Rekord', render: (row) => h`<span class="cell-mono">${row.name} ${row.type}</span>` },
          { label: 'Stan', render: statusRow },
          { label: 'Obecnie', render: (row) => h`<span class="small muted">${recordsText(row.existing) || '—'}</span>` },
          { label: 'Po imporcie', render: (row) => h`<span class="small">${recordsText(row.desired) || '—'}</span>` },
        ],
        rows: diff.rows,
        empty: 'Brak różnic — strefa jest identyczna.',
      }), { padded: false, sub: `${diff.rows.length} grup rekordów` })}
      <form method="post" action="${A}/${planId}/apply" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="remove_missing" value="1"> <span>Usuń rekordy oznaczone jako „usunięty” (domyślnie zachowujemy stare rekordy)</span></label></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit" data-confirm="Zastosować diff do strefy ${domain.name}?">Zastosuj zmiany</button><a class="btn btn-ghost" href="${A}">Anuluj</a></div>
      </form>`;
    return page(ctx, { title: 'Diff strefy DNS', subtitle: `${domain.name} · ${source}`, body, wide: true });
  });

  router.post(`${A}/:id/apply`, (ctx) => {
    const plan = get('SELECT * FROM dns_import_plans WHERE id = ?', String(ctx.params.id));
    if (!plan || plan.applied_at || new Date(plan.expires_at) < new Date() || plan.actor !== ctx.user.username) return ctx.redirect(`${A}?flash=Plan%20wygas%C5%82%20lub%20jest%20nieprawid%C5%82owy&type=error`);
    const domain = get('SELECT * FROM domains WHERE id = ?', plan.domain_id);
    if (!domain) return ctx.redirect(`${A}?flash=Domena%20nie%20istnieje&type=error`);
    let parsed;
    try { parsed = JSON.parse(plan.plan); } catch { return ctx.redirect(`${A}?flash=Uszkodzony%20plan&type=error`); }
    const removeMissing = String(ctx.body.remove_missing || '') === '1';
    let applied = 0; let removed = 0;
    for (const row of parsed.diff.rows) {
      if (row.status === 'same') continue;
      if (row.status === 'removed' && !removeMissing) continue;
      run('DELETE FROM dns_records WHERE domain_id = ? AND name = ? AND type = ?', domain.id, row.name, row.type);
      if (row.status !== 'removed') {
        for (const record of row.desired) {
          run('INSERT INTO dns_records(domain_id,name,type,value,priority,ttl) VALUES(?,?,?,?,?,?)', domain.id, record.name, record.type, record.value, record.priority ?? null, record.ttl ?? 3600);
          applied++;
        }
      } else removed++;
    }
    run('UPDATE dns_import_plans SET applied_at = ? WHERE id = ?', nowIso(), plan.id);
    try { rebuildZone(domain.name); } catch { /* best effort */ }
    try { apply({ dns: true }); } catch { /* best effort */ }
    audit(ctx.user.username, 'admin', 'dns.import', domain.name, `${applied} zmienionych, ${removed} usuniętych`);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(`Strefa ${domain.name} zaktualizowana: ${applied} rekordów, ${removed} usuniętych`)}`);
  });
}
