// User DMARC aggregate report inbox (paste XML from rua).
import { all, run, nowIso } from '../db.mjs';
import { html as h, formatDate } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import { visibleDomains } from '../core/access.mjs';
import { parseDmarcReport, summarizeDmarc } from '../dmarc.mjs';

const A = '/user/dmarc';

export function capDmarcReports(userId, domain) {
  run('DELETE FROM dmarc_reports WHERE user_id = ? AND domain = ? AND id NOT IN (SELECT id FROM dmarc_reports WHERE user_id = ? AND domain = ? ORDER BY id DESC LIMIT 500)', userId, domain, userId, domain);
}

export function register(router) {
  router.get(A, (ctx) => {
    const domains = visibleDomains(ctx.user).map((domain) => domain.name);
    const reports = domains.length ? all(`SELECT * FROM dmarc_reports WHERE user_id = ? ORDER BY id DESC LIMIT 50`, ctx.user.id) : [];
    const records = reports.flatMap((report) => { try { return JSON.parse(report.records); } catch { return []; } });
    const summary = summarizeDmarc(records);
    const body = h`
      ${alert('Wklej XML raportu zbiorczego DMARC (rua) z Google/Microsoft lub innego dostawcy. Panel parsuje raport lokalnie, zapisuje podsumowanie i nie wysyła go na zewnątrz.', 'info')}
      ${card('Dodaj raport DMARC', h`<form method="post" action="${A}" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="field"><label class="field-label" for="dmarc-domain">Domena</label><select id="dmarc-domain" name="domain">${domains.map((domain) => h`<option>${domain}</option>`)}</select></div>
        <div class="field"><label class="field-label" for="dmarc-xml">XML raportu</label><textarea id="dmarc-xml" name="xml" rows="10" class="code-block" required placeholder="&lt;feedback&gt;…&lt;/feedback&gt; lub base64 pliku .xml.gz"></textarea><p class="field-help">Wklej XML albo base64 gzip; ZIP nie jest obsługiwany.</p></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit" ${domains.length ? '' : 'disabled'}>Przetwórz raport</button></div>
      </form>`, { sub: domains.length ? 'Raport jest przypisywany do wybranej domeny' : 'Najpierw dodaj domenę' })}
      ${card('Podsumowanie', summary.total ? h`
        <div class="grid grid-3">
          <div><span class="small muted">Wiadomości</span><strong class="stat-value">${summary.total}</strong></div>
          <div><span class="small muted">Zgodne</span><strong class="stat-value">${summary.passed}</strong></div>
          <div><span class="small muted">Niezgodne</span><strong class="stat-value">${summary.failed}</strong></div>
        </div>
        <p class="small muted mt-12">Skuteczność: ${summary.pass_rate}% (ważona liczbą wiadomości).</p>
        ${summary.recommendations?.length ? h`<div class="alert alert-warn mt-12"><strong>Rekomendacje</strong><ul class="u-m0">${summary.recommendations.map((item) => h`<li>${item}</li>`)}</ul></div>` : ''}
        ${summary.sources.length ? table({ columns: [{ label: 'Źródło IP', render: (row) => h`<span class="cell-mono">${row.source_ip}</span>` }, { label: 'Wiadomości', key: 'count' }, { label: 'Pass', key: 'pass' }, { label: 'Fail', render: (row) => badge(String(row.fail), row.fail ? 'danger' : 'ok') }], rows: summary.sources }) : ''}
      ` : '<p class="small muted">Brak raportów. Wklej pierwszy XML powyżej.</p>', { sub: 'Ostatnie 50 raportów' })}
      ${card('Historia', reports.length ? table({
        columns: [
          { label: 'Domena', key: 'domain' },
          { label: 'Organizacja', key: 'org_name' },
          { label: 'Okres', render: (row) => `${formatDate(row.date_begin)} – ${formatDate(row.date_end)}` },
          { label: 'Polityka', render: (row) => badge(row.policy || '—', row.policy === 'reject' ? 'ok' : row.policy === 'quarantine' ? 'warn' : 'muted') },
          { label: 'Rekordy', render: (row) => String(JSON.parse(row.records || '[]').length) },
          { label: 'Dodano', render: (row) => formatDate(row.created_at, { time: true }) },
        ],
        rows: reports,
        empty: 'Brak raportów.',
      }) : '<p class="small muted">Brak zapisanych raportów.</p>', { padded: false })}
    `;
    return page(ctx, { title: 'Raporty DMARC', subtitle: 'Zgodność SPF/DKIM z raportów rua', body, wide: true });
  });

  router.post(A, (ctx) => {
    const domain = String(ctx.body.domain || '').trim().toLowerCase();
    if (!visibleDomains(ctx.user).some((row) => row.name === domain)) return ctx.redirect(`${A}?flash=Domena%20nie%20nale%C5%BCy%20do%20konta&type=error`);
    const parsed = parseDmarcReport(ctx.body.xml);
    if (!parsed.ok) return ctx.redirect(`${A}?flash=${encodeURIComponent(parsed.error)}&type=error`);
    const report = parsed.report;
    if (report.domain && report.domain !== domain) return ctx.redirect(`${A}?flash=Raport%20dotyczy%20innej%20domeny&type=error`);
    run('INSERT INTO dmarc_reports(user_id,domain,report_id,org_name,date_begin,date_end,policy,records,created_at) VALUES(?,?,?,?,?,?,?,?,?)',
      ctx.user.id, domain, report.report_id, report.org_name, report.date_begin, report.date_end, report.policy, JSON.stringify(report.records), nowIso());
    capDmarcReports(ctx.user.id, domain);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(`Raport ${report.org_name || ''} zapisany: ${report.records.length} rekordów`)}`);
  });
}
