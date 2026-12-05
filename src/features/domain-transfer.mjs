// Domain transfer readiness using public RDAP status.
import { html as h, formatDate } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList, badge } from '../ui/components.mjs';
import { visibleDomains } from '../core/access.mjs';
import { setting, setSetting } from '../db.mjs';
import { fetchDomainStatus } from '../domainstatus.mjs';

const A = '/user/domains/transfer';

export function register(router) {
  router.get(A, (ctx) => {
    const domains = visibleDomains(ctx.user);
    const selected = String(ctx.query.domain || domains[0]?.name || '');
    const storedStatus = ctx.query.checked === '1' ? (() => { try { return JSON.parse(setting(`domain_rdap:${ctx.user.id}`, '') || 'null'); } catch { return null; } })() : null;
    const status = storedStatus && (!storedStatus.domain || storedStatus.domain === selected) ? storedStatus : null;
    const body = h`
      ${alert('To centrum gotowości transferu. Panel sprawdza publiczny RDAP (statusy, blokady, rejestratora) i pokazuje checklistę. Kod EPP/auth-info pobierasz u obecnego rejestratora i przekazujesz nowemu — panel go nie przechowuje.', 'info')}
      ${card('Sprawdź domenę', h`<form method="post" action="${A}" class="row">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <select name="domain" aria-label="Domena">${domains.map((domain) => h`<option value="${domain.name}" ${domain.name === selected ? 'selected' : ''}>${domain.name}</option>`)}</select>
        <button class="btn btn-primary" type="submit">Sprawdź status RDAP</button>
      </form>`, { sub: 'Publiczny RDAP; brak danych klienta' })}
      ${!domains.length ? alert('Najpierw dodaj domenę.', 'warn') : card(`Gotowość · ${selected}`, h`
        ${status ? status.ok ? h`
          ${kvList([
            ['Rejestrator', status.registrar || '—'],
            ['Statusy', status.statuses.join(', ') || '—'],
            ['Wygasa', status.expiration ? formatDate(status.expiration) : '—'],
            ['Transfer lock', status.transferLocked ? badge('zablokowany', 'warn') : badge('brak blokady', 'ok')],
            ['Gotowa do transferu', status.ready ? badge('tak', 'ok') : badge('nie', 'danger')],
            ['Blokady', status.blockers.join(', ') || '—'],
          ])}
          ${status.transferLocked ? alert('Odblokuj transfer u obecnego rejestratora (clientTransferProhibited) przed złożeniem wniosku.', 'warn') : ''}
        ` : alert(status.error || 'Nie udało się sprawdzić RDAP', 'danger') : '<p class="small muted">Wybierz domenę i uruchom sprawdzenie.</p>'}
      `, { sub: 'Dane publiczne RDAP, nie stan umowy u rejestratora' })}
      ${card('Checklista transferu', h`<ol class="stack">
        <li>Upewnij się, że domena ma odblokowany transfer i znasz kod EPP/auth-info.</li>
        <li>Zachowaj obecne rekordy DNS — transfer rejestratora nie musi zmieniać DNS, ale sprawdź nameservery.</li>
        <li>Złóż wniosek u nowego rejestratora i opłać transfer.</li>
        <li>Potwierdź transfer e-mailem, jeśli obecny rejestrator tego wymaga.</li>
        <li>Po zakończeniu sprawdź RDAP ponownie i zaktualizuj DNS w panelu.</li>
      </ol><p class="small muted mt-12">Panel nie inicjuje transferu automatycznie i nie przechowuje kodu EPP.</p>`)}
    `;
    return page(ctx, { title: 'Transfer domeny', subtitle: 'Gotowość i checklista przeniesienia', body, wide: true });
  });

  router.post(A, async (ctx) => {
    const domain = String(ctx.body.domain || '').trim().toLowerCase();
    const owned = visibleDomains(ctx.user).some((row) => row.name === domain);
    if (!owned) return ctx.redirect(`${A}?flash=Domena%20nie%20nale%C5%BCy%20do%20konta&type=error`);
    const result = await fetchDomainStatus(domain);
    setSetting(`domain_rdap:${ctx.user.id}`, JSON.stringify(result));
    return ctx.redirect(`${A}?domain=${encodeURIComponent(domain)}&checked=1`);
  });
}
