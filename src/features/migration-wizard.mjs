// User-facing whole-hosting migration checklist.
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, kvList } from '../ui/components.mjs';
import { visibleDomains } from '../core/access.mjs';
import { buildChecklist, migrationInputs, saveMigrationPlan, setMigrationCutover } from '../migrationwizard.mjs';

const A = '/user/migrate';

function domainOptions(ctx, selected) {
  return visibleDomains(ctx.user).map((domain) => h`<option value="${domain.name}" ${domain.name === selected ? 'selected' : ''}>${domain.name}</option>`);
}

function stepActions(domain) {
  return {
    site: '<a class="link" href="/user/files">Pliki</a>',
    database: '<a class="link" href="/user/databases">Bazy</a>',
    mail: '<a class="link" href="/user/email">Poczta</a>',
    dns: '<a class="link" href="/user/dns">Strefa DNS</a>',
    backup: '<a class="link" href="/user/backups">Backupy</a>',
    'mail-import': '<a class="link" href="/user/imapsync">IMAPSync</a>',
    cutover: '',
  };
}

export function register(router) {
  router.get(A, (ctx) => {
    const domains = visibleDomains(ctx.user);
    const selected = String(ctx.query.domain || domains[0]?.name || '');
    const inputs = selected ? migrationInputs(ctx.user, selected) : null;
    const checklist = inputs ? buildChecklist(inputs) : null;
    const body = h`
      ${alert('Kreator prowadzi przez stronę, bazy, pocztę, DNS i końcowe przełączenie NS. Kroki oznaczone jako opcjonalne możesz pominąć; checklista pokazuje realne dane z panelu, nie deklaracje.', 'info')}
      ${card('Wybierz cel migracji', h`<form method="get" action="${A}" class="row"><select name="domain" aria-label="Domena">${domainOptions(ctx, selected)}</select><button class="btn btn-secondary" type="submit">Pokaż checklistę</button></form>`, { sub: 'Jedna domena na raz; dla kolejnych powtórz przepływ' })}
      ${!domains.length ? alert('Najpierw dodaj domenę w Domy i strony.', 'warn') : inputs ? h`
        ${card(`Checklista · ${selected}`, h`
          <div class="spread mb-12"><strong>${checklist.done}/${checklist.total} kroków</strong>${badge(checklist.done === checklist.total ? 'gotowe' : 'w toku', checklist.done === checklist.total ? 'ok' : 'warn')}</div>
          ${table({
            columns: [
              { label: 'Krok', render: (row) => h`<span class="cell-strong">${row.label}</span>` },
              { label: 'Stan', render: (row) => badge(row.done ? 'OK' : 'do zrobienia', row.done ? 'ok' : 'warn') },
              { label: 'Szczegóły', render: (row) => h`<span class="small muted">${row.detail}</span>` },
              { label: 'Narzędzie', render: (row) => stepActions(selected)[row.key] || '—' },
            ],
            rows: checklist.steps,
          })}
        `)}
        ${card('Źródło migracji', h`<form method="post" action="${A}/plan" class="oa-form">
          <input type="hidden" name="_csrf" value="${ctx.csrf}">
          <input type="hidden" name="domain" value="${selected}">
          <div class="form-grid">
            <div class="field"><label class="field-label" for="m-host">Stary hosting (opcjonalnie)</label><input id="m-host" name="source_host" value="${inputs.plan?.source_host || ''}" placeholder="panel.stary-hosting.pl"></div>
            <div class="field"><label class="field-label" for="m-ip">Stary adres IP</label><input id="m-ip" name="source_ip" value="${inputs.plan?.source_ip || ''}" placeholder="203.0.113.10"></div>
            <div class="field field-full"><label class="field-label" for="m-ns">Stare nameservery</label><input id="m-ns" name="source_ns" value="${inputs.plan?.source_ns || ''}" placeholder="ns1.stary-hosting.pl, ns2.stary-hosting.pl"></div>
          </div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz plan</button></div>
        </form>`, { sub: 'Dane źródła są tylko notatką do cutoveru' })}
        ${card('Przełączenie DNS', h`<p class="small muted">Po testach strony i poczty zmień delegację NS u rejestratora na nameservery panelu. Potwierdź to tutaj, aby zamknąć checklistę.</p>
          <form method="post" action="${A}/cutover" class="inline mt-12"><input type="hidden" name="_csrf" value="${ctx.csrf}"><input type="hidden" name="domain" value="${selected}"><input type="hidden" name="cutover" value="${inputs.cutover ? '0' : '1'}"><button class="btn ${inputs.cutover ? 'btn-ghost' : 'btn-primary'}" type="submit">${inputs.cutover ? 'Cofnij potwierdzenie' : 'Potwierdzam przełączenie DNS'}</button></form>`, { sub: inputs.cutover ? 'cutover potwierdzony' : 'krok ręczny' })}
        ${card('Co dalej', kvList([['Strona', selected], ['Pliki', String(inputs.siteFiles)], ['Bazy', String(inputs.databases)], ['Skrzynki', String(inputs.mailboxes)], ['Rekordy DNS', String(inputs.dnsRecords)]]))}
      ` : ''}
    `;
    return page(ctx, { title: 'Migracja hostingu', subtitle: 'Strona, poczta, DNS i cutover w jednej checkliście', body, wide: true });
  });

  router.post(`${A}/plan`, (ctx) => {
    const result = saveMigrationPlan(ctx.user, ctx.body);
    return ctx.redirect(`${A}?domain=${encodeURIComponent(result.domain || ctx.body.domain || '')}&flash=${encodeURIComponent(result.ok ? 'Plan zapisany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/cutover`, (ctx) => {
    const result = setMigrationCutover(ctx.user, String(ctx.body.domain || ''), ctx.body.cutover === '1');
    return ctx.redirect(`${A}?domain=${encodeURIComponent(ctx.body.domain || '')}&flash=${encodeURIComponent(result.ok ? 'Checklista zaktualizowana' : result.error)}${result.ok ? '' : '&type=error'}`);
  });
}
