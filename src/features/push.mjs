// User-facing Web Push subscription management.
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList, badge } from '../ui/components.mjs';
import { vapidPublicKey, pushSubscriptions, subscribePush, unsubscribePush, pushPreferences, savePushPreferences, sendPushToUser, PUSH_EVENTS } from '../webpush.mjs';

const A = '/user/push';

export function register(router) {
  router.get(A, (ctx) => {
    const subscriptions = pushSubscriptions(ctx.user.id);
    const publicKey = vapidPublicKey();
    const prefs = pushPreferences(ctx.user.id);
    const eventLabels = { security: 'Bezpieczeństwo', billing: 'Płatności', backup: 'Kopie zapasowe', dns: 'DNS', ssl: 'Certyfikaty SSL', quota: 'Limity i użycie', system: 'System', general: 'Inne' };
    const body = h`
      ${alert('Powiadomienia push działają tylko na HTTPS (lub localhost) i po zainstalowaniu/otwarciu PWA. Panel nie wysyła danych logowania w powiadomieniu.', 'info')}
      ${card('Subskrypcje tego urządzenia', subscriptions.length ? kvList(subscriptions.map((sub) => [String(sub.user_agent || 'Urządzenie').slice(0, 80), h`${badge('aktywna', 'ok')} <span class="small muted">${sub.created_at}</span>`])) : '<p class="small muted">Brak subskrypcji push.</p>', { sub: 'Każde urządzenie subskrybuje osobno' })}
      ${card('Preferencje powiadomień', h`<form method="post" action="${A}/prefs" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="criticalOnly" value="1" ${prefs.criticalOnly ? 'checked' : ''}> <span>Tylko krytyczne zdarzenia (ostrzeżenia i błędy)</span></label><p class="field-help">Po wyłączeniu push dostaje również informacje i potwierdzenia.</p></div>
        <div class="field field-full"><span class="field-label">Zdarzenia push</span><div class="radio-row">${PUSH_EVENTS.map((event) => h`<label class="check-field"><input type="checkbox" name="event_${event}" value="1" ${prefs.events[event] ? 'checked' : ''}> <span>${eventLabels[event] || event}</span></label>`)}</div></div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Zapisz preferencje</button></div>
      </form>`, { sub: 'Domyślnie pushuje tylko warn/danger; typ zdarzenia osobno' })}
      ${card('Test powiadomienia', h`<form method="post" action="${A}/test" class="inline"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-secondary" type="submit" ${subscriptions.length ? '' : 'disabled'}>Wyślij test push</button></form>${subscriptions.length ? '' : '<p class="small muted mt-12">Najpierw włącz subskrypcję na tym urządzeniu.</p>'}`, { sub: 'Sprawdza VAPID, szyfrowanie i endpoint' })}
      ${card('Włącz powiadomienia', h`
        <p class="small muted">Krytyczne zdarzenia (awarie, kończące się limity, wygasające certyfikaty) mogą trafić do systemowego powiadomienia.</p>
        <div class="row mt-12"><button class="btn btn-primary" type="button" data-push-enable>Włącz powiadomienia push</button><button class="btn btn-ghost" type="button" data-push-disable ${subscriptions.length ? '' : 'disabled'}>Wyłącz na tym urządzeniu</button></div>
        <p class="small muted mt-12" data-push-status role="status"></p>
        <script>
        (() => {
          const key = '${publicKey}';
          const status = document.querySelector('[data-push-status]');
          const enable = document.querySelector('[data-push-enable]');
          const disable = document.querySelector('[data-push-disable]');
          const csrf = document.querySelector('meta[name="csrf-token"]')?.content || '';
          const unb64 = (value) => Uint8Array.from(atob(String(value).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
          const say = (text) => { if (status) status.textContent = text; };
          if (!('serviceWorker' in navigator) || !('PushManager' in window)) say('Ta przeglądarka nie obsługuje Web Push.');
          enable?.addEventListener('click', async () => {
            try {
              if (Notification.permission === 'default') await Notification.requestPermission();
              if (Notification.permission !== 'granted') throw new Error('Brak zgody na powiadomienia');
              const registration = await navigator.serviceWorker.ready;
              const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(key) });
              const response = await fetch('${A}/subscribe', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ _csrf: csrf, subscription: subscription.toJSON() }) });
              const result = await response.json();
              if (!result.ok) throw new Error(result.error || 'Nie udało się zapisać subskrypcji');
              say('Powiadomienia push włączone.'); window.location.reload();
            } catch (error) { say(error.message || 'Nie udało się włączyć powiadomień'); }
          });
          disable?.addEventListener('click', async () => {
            try {
              const registration = await navigator.serviceWorker.ready;
              const subscription = await registration.pushManager.getSubscription();
              if (!subscription) return say('To urządzenie nie ma subskrypcji.');
              await fetch('${A}/unsubscribe', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify({ _csrf: csrf, endpoint: subscription.endpoint }) });
              await subscription.unsubscribe();
              say('Subskrypcja usunięta.'); window.location.reload();
            } catch (error) { say(error.message || 'Nie udało się usunąć subskrypcji'); }
          });
        })();
        </script>`)}
    `;
    return page(ctx, { title: 'Powiadomienia push', subtitle: 'Krytyczne zdarzenia na telefonie', body });
  });

  router.post(`${A}/prefs`, (ctx) => {
    const events = Object.fromEntries(PUSH_EVENTS.map((event) => [event, ctx.body[`event_${event}`] === '1']));
    savePushPreferences(ctx.user.id, { criticalOnly: ctx.body.criticalOnly === '1', events });
    return ctx.redirect(`${A}?flash=Preferencje%20push%20zapisane`);
  });

  router.post(`${A}/test`, async (ctx) => {
    const result = await sendPushToUser(ctx.user.id, { title: 'Test OpenAdmin', body: 'Powiadomienia push działają.', url: '/user/push', tag: 'oa-test' });
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.sent ? `Wysłano test do ${result.sent} urządzeń` : (result.errors?.[0] || 'Brak subskrypcji push'))}${result.sent ? '' : '&type=error'}`);
  });

  router.post(`${A}/subscribe`, (ctx) => {
    const result = subscribePush(ctx.user.id, ctx.body.subscription || {}, ctx.req.headers['user-agent']);
    return { json: result };
  });

  router.post(`${A}/unsubscribe`, (ctx) => {
    unsubscribePush(ctx.user.id, ctx.body.endpoint);
    return { json: { ok: true } };
  });
}
