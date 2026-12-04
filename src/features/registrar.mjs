// Administrator registrar credentials and manual NS delegation.
import { all } from '../db.mjs';
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList } from '../ui/components.mjs';
import { registrarConfig, saveRegistrarConfig, updateRegistrarNs, normalizeNameservers } from '../registrar.mjs';

const A = '/admin/registrar';

export function register(router) {
  router.get(A, (ctx) => {
    const config = registrarConfig();
    const domains = all('SELECT name FROM domains ORDER BY name');
    const body = h`
      ${alert('Dane API rejestratora są szyfrowane. Automatyczny failover zmienia delegację NS tylko po przejściu primary w stan degraded i tylko dla włączonej opcji; bez tego panel pokazuje wyłącznie rekomendację.', 'info')}
      ${card('Rejestrator', h`<form method="post" action="${A}/config" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="reg-provider">Dostawca</label><select id="reg-provider" name="provider"><option value="porkbun" ${config.provider === 'porkbun' ? 'selected' : ''}>Porkbun</option><option value="godaddy" ${config.provider === 'godaddy' ? 'selected' : ''}>GoDaddy</option></select></div>
          <div class="field"><label class="field-label" for="reg-key">API key</label><input id="reg-key" name="api_key" value="${config.api_key}" autocomplete="off"></div>
          <div class="field"><label class="field-label" for="reg-secret">API secret</label><input id="reg-secret" name="secret" type="password" placeholder="${config.secret_set ? 'sekret zapisany — wpisz nowy, aby zmienić' : 'sekret API'}" autocomplete="new-password"></div>
        </div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="auto_failover" value="1" ${config.auto_failover ? 'checked' : ''}> <span>Automatycznie przełączaj delegację NS, gdy primary DNS jest niedostępny</span></label><p class="field-help">Wymaga dwóch nameserverów; panel użyje zdrowego secondary i zapasowego NS. Sprawdź politykę rejestratora przed włączeniem.</p></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz rejestratora</button></div>
      </form>`, { sub: config.configured ? `${config.provider} · dane zapisane` : 'rejestrator nie jest skonfigurowany' })}
      ${card('Ręczna delegacja NS', h`<form method="post" action="${A}/ns" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="reg-domain">Domena</label><select id="reg-domain" name="domain">${domains.map((domain) => h`<option>${domain.name}</option>`)}</select></div>
          <div class="field"><label class="field-label" for="reg-ns">Nameservery (2–4, po przecinku)</label><input id="reg-ns" name="nameservers" placeholder="ns1.example.com, ns2.example.com" required></div>
        </div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit" data-confirm="Zmienić delegację NS w rejestratorze?">Zmień delegację</button></div>
      </form>`, { sub: 'Faktyczna zmiana po stronie rejestratora; sprawdź strefę secondary przed zapisem' })}
      ${card('Stan', kvList([['Aktywny failover', config.auto_failover ? 'tak' : 'nie'], ['Dostawca', config.provider], ['Domena', config.api_key ? 'klucz ustawiony' : 'brak klucza']]))}
    `;
    return page(ctx, { title: 'Rejestrator i delegacja', subtitle: 'NS failover po stronie rejestratora', body });
  });

  router.post(`${A}/config`, (ctx) => {
    const result = saveRegistrarConfig(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Rejestrator zapisany' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/ns`, async (ctx) => {
    const result = await updateRegistrarNs(ctx.body.domain, normalizeNameservers(ctx.body.nameservers));
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? `Delegacja ${result.domain} zmieniona` : result.error)}${result.ok ? '' : '&type=error'}`);
  });
}
