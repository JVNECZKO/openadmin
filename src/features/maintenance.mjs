// Admin maintenance-mode controls.
import { html as h, e } from '../util.mjs';
import { setting } from '../db.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList } from '../ui/components.mjs';
import { maintenanceState, saveMaintenance } from '../maintenance.mjs';
import { VERSION } from '../config.mjs';

const A = '/admin/maintenance';

export function maintenancePage() {
  const state = maintenanceState();
  const brand = setting('brand_name', 'OpenAdmin');
  return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="refresh" content="120"><title>Prace serwisowe · ${e(brand)}</title><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"></head><body class="login-body"><div class="login-wrap single"><div class="login-card" data-maintenance><h1>Prace serwisowe</h1><p>${e(state.message)}</p>${state.until ? `<p class="small muted">Planowane zakończenie: ${e(state.until)}</p>` : ''}<a class="btn btn-primary" href="/">Spróbuj ponownie</a></div></div></body></html>`;
}

function localInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function register(router) {
  router.get(A, (ctx) => {
    const state = maintenanceState();
    const body = h`
      ${alert('Tryb serwisowy blokuje panel klientom i resellerom, ale administrator nadal może się zalogować. Komunikacja publiczna nie zawiera danych klientów.', 'info')}
      ${card('Tryb serwisowy', h`<form method="post" action="${A}" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="enabled" value="1" ${state.configured ? 'checked' : ''}> <span>Włącz tryb serwisowy</span></label></div>
        <div class="field"><label class="field-label" for="maint-from">Automatyczne rozpoczęcie</label><input id="maint-from" name="from" type="datetime-local" value="${localInput(state.from)}"><p class="field-help">Puste = od razu.</p></div>
        <div class="field"><label class="field-label" for="maint-until">Automatyczne zakończenie</label><input id="maint-until" name="until" type="datetime-local" value="${localInput(state.until)}"><p class="field-help">Puste = wyłącz ręcznie.</p></div>
        <div class="field"><label class="field-label" for="maint-msg">Komunikat</label><textarea id="maint-msg" name="message" rows="3" maxlength="500">${state.message}</textarea></div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="allow_admin" value="1" ${state.allow_admin ? 'checked' : ''}> <span>Administratorzy zachowują dostęp</span></label></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz tryb</button><button class="btn btn-secondary" type="submit" formaction="${A}/off">Wyłącz teraz</button></div>
      </form>`, { sub: state.enabled ? `aktywny${state.until ? ` do ${state.until}` : ''}` : state.pending ? `zaplanowany od ${state.from}` : state.expired ? 'wygasł' : 'wyłączony' })}
      ${card('Stan', kvList([['Włączony', state.enabled ? 'tak' : 'nie'], ['Od', state.from || 'od razu'], ['Do', state.until || 'ręcznie'], ['Komunikat', state.message], ['Admin bypass', state.allow_admin ? 'tak' : 'nie']]))}
    `;
    return page(ctx, { title: 'Tryb serwisowy', subtitle: 'Planowane prace i dostęp administratora', body });
  });

  router.post(A, (ctx) => {
    const result = saveMaintenance(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? (result.enabled ? 'Tryb serwisowy włączony' : 'Tryb serwisowy wyłączony') : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/off`, (ctx) => {
    saveMaintenance({ enabled: false }, ctx.user.username);
    return ctx.redirect(`${A}?flash=Tryb%20serwisowy%20wy%C5%82%C4%85czony`);
  });
}
