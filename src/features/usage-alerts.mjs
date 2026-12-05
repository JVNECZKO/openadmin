// Admin controls for per-account quota threshold notifications.
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList } from '../ui/components.mjs';
import { usageThresholds, saveUsageThresholds, runUsageAlerts } from '../usagealerts.mjs';
import { serviceList, serviceAlertState, runServiceAlerts } from '../servicealerts.mjs';

const A = '/admin/usage-alerts';

export function register(router) {
  router.get(A, (ctx) => {
    const thresholds = usageThresholds();
    const services = serviceList();
    const serviceState = serviceAlertState();
    const body = h`
      ${alert('Alerty są wysyłane, gdy konto przekroczy próg dysku, transferu lub skrzynek. Trafiają do użytkownika jako powiadomienie in-app i push (kategoria quota), z deduplikacją 24 h.', 'info')}
      ${card('Progi', h`<form method="post" action="${A}" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="ua-disk">Dysk (%)</label><input id="ua-disk" name="disk" type="number" min="50" max="100" value="${thresholds.disk}" required></div>
          <div class="field"><label class="field-label" for="ua-bandwidth">Transfer 30 dni (%)</label><input id="ua-bandwidth" name="bandwidth" type="number" min="50" max="100" value="${thresholds.bandwidth}" required></div>
          <div class="field"><label class="field-label" for="ua-mailbox">Skrzynki (%)</label><input id="ua-mailbox" name="mailbox" type="number" min="50" max="100" value="${thresholds.mailbox}" required></div>
        </div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz progi</button><button class="btn btn-secondary" type="submit" formaction="${A}/run">Sprawdź teraz</button></div>
      </form>`, { sub: 'Domyślnie 85 / 90 / 85%' })}
      ${card('Usługi systemowe', h`
        <p class="small muted">Alerty o przejściu running → stopped dla: ${services.join(', ')}. W sandboxie kontrola jest pominięta.</p>
        ${kvList(services.map((service) => [service, serviceState[service] || 'brak danych']))}
        <form method="post" action="${A}/services" class="inline mt-12"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-secondary" type="submit">Sprawdź usługi</button></form>
      `, { sub: 'przejścia stanu usług, nie tylko progi kont' })}
      ${card('Jak liczone', kvList([['Dysk', 'maks. z sumy disk_mb domen i usage_daily'], ['Transfer', 'suma usage_daily z 30 dni'], ['Skrzynki', 'suma used_mb / suma quota_mb'], ['Deduplikacja', '24 h na konto i metrykę']]))}
    `;
    return page(ctx, { title: 'Alerty progowe', subtitle: 'Użycie kont i powiadomienia', body });
  });

  router.post(A, (ctx) => {
    const result = saveUsageThresholds(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Progi zapisane' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/run`, async (ctx) => {
    const result = await runUsageAlerts();
    return ctx.redirect(`${A}?flash=${encodeURIComponent(`Sprawdzono ${result.checked} kont, wysłano ${result.sent} alertów`)}`);
  });

  router.post(`${A}/services`, async (ctx) => {
    const result = await runServiceAlerts();
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.skipped ? result.reason : `Sprawdzono ${result.checked} usług, alertów: ${result.alerts.length}`)}`);
  });
}
