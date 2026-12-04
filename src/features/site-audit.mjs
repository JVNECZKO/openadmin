// User-facing static site audit (performance proxies + basic accessibility).
import { all } from '../db.mjs';
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import { visibleDomains } from '../core/access.mjs';
import { runSiteAudit } from '../siteaudit.mjs';

const A = '/user/site-audit';

function auditPage(ctx, result = null) {
  const domains = visibleDomains(ctx.user);
  const selected = String(ctx.body?.domain || ctx.query.domain || domains[0]?.name || '');
  const scheme = String(ctx.body?.scheme || ctx.query.scheme || (domains.find((d) => d.name === selected)?.ssl ? 'https' : 'http'));
  const body = h`
    ${alert('Audyt jest statyczny: mierzy odpowiedź HTTP, wagę HTML, nagłówki i podstawową dostępność. Nie udaje Lighthouse ani Core Web Vitals w przeglądarce.', 'info')}
    ${card('Audyt strony', h`<form method="post" action="${A}" class="row">
      <input type="hidden" name="_csrf" value="${ctx.csrf}">
      <select name="domain" aria-label="Domena">${domains.map((domain) => h`<option value="${domain.name}" ${domain.name === selected ? 'selected' : ''}>${domain.name}</option>`)}</select>
      <select name="scheme" aria-label="Protokół"><option value="https" ${scheme === 'https' ? 'selected' : ''}>HTTPS</option><option value="http" ${scheme === 'http' ? 'selected' : ''}>HTTP</option></select>
      <button class="btn btn-primary" type="submit">Uruchom audyt</button>
    </form>`, { sub: 'Publiczny adres domeny; strony za logowaniem mogą wymagać osobnego audytu' })}
    ${result ? (result.ok ? h`
      ${card(`Wynik audytu · ${result.url}`, h`
        <div class="spread mb-12"><strong>${result.score}/100 · ${result.grade}</strong>${badge(result.grade, result.score >= 85 ? 'ok' : result.score >= 60 ? 'warn' : 'danger')}</div>
        ${kvList([
          ['Kod HTTP', String(result.metrics.status)],
          ['Czas odpowiedzi', `${result.metrics.responseMs} ms`],
          ['HTML', `${Math.round(result.metrics.bytes / 1024)} KB`],
          ['Obrazy / skrypty / CSS', `${result.metrics.images} / ${result.metrics.scripts} / ${result.metrics.stylesheets}`],
        ])}
        ${table({
          columns: [
            { label: 'Kontrola', key: 'label' },
            { label: 'Stan', render: (row) => badge(row.status === 'pass' ? 'OK' : row.status === 'warn' ? 'uwaga' : 'błąd', row.status === 'pass' ? 'ok' : row.status === 'warn' ? 'warn' : 'danger') },
            { label: 'Szczegóły', key: 'detail' },
            { label: 'Popraw', key: 'fix' },
          ],
          rows: result.checks,
        })}
        <p class="small muted mt-12">${result.note}</p>
      `, { sub: 'Statyczne metryki i dostępność' })}
    ` : alert(result.error || 'Audyt nie powiódł się', 'danger')) : ''}
  `;
  return { body, domains };
}

export function register(router) {
  router.get(A, (ctx) => {
    const result = auditPage(ctx);
    return page(ctx, { title: 'Audyt strony', subtitle: 'Wydajność i dostępność', body: result.body, wide: true });
  });

  router.post(A, async (ctx) => {
    const domain = all('SELECT * FROM domains WHERE name = ? AND user_id = ?', String(ctx.body.domain || ''), ctx.user.id)[0];
    if (!domain) return ctx.redirect(`${A}?flash=Domena%20nie%20nale%C5%BCy%20do%20konta&type=error`);
    const audit = await runSiteAudit(domain.name, { scheme: String(ctx.body.scheme || (domain.ssl ? 'https' : 'http')) });
    const result = auditPage(ctx, audit);
    return page(ctx, { title: 'Audyt strony', subtitle: 'Wynik statycznego audytu', body: result.body, wide: true });
  });
}
