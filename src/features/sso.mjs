// Admin OIDC/SSO configuration.
import { html as h } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, alert, kvList } from '../ui/components.mjs';
import { oidcConfig, saveOidcConfig, discover } from '../oidc.mjs';

const A = '/admin/sso';

export function register(router) {
  router.get(A, (ctx) => {
    const config = oidcConfig();
    const body = h`
      ${alert('SSO loguje tylko istniejących użytkowników po zweryfikowanym e-mailu z IdP. Nie tworzy kont automatycznie i nie omija lokalnego 2FA. Skonfiguruj w IdP redirect URI podany poniżej.', 'info')}
      ${card('OpenID Connect', h`<form method="post" action="${A}/config" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="oidc-issuer">Issuer</label><input id="oidc-issuer" name="issuer" type="url" value="${config.issuer}" placeholder="https://accounts.example.com" required></div>
          <div class="field"><label class="field-label" for="oidc-client">Client ID</label><input id="oidc-client" name="client_id" value="${config.client_id}" required></div>
          <div class="field"><label class="field-label" for="oidc-secret">Client Secret</label><input id="oidc-secret" name="secret" type="password" placeholder="${config.secret_set ? 'sekret zapisany — wpisz nowy' : 'sekret klienta'}" autocomplete="new-password"></div>
          <div class="field"><label class="field-label" for="oidc-redirect">Redirect URI</label><input id="oidc-redirect" name="redirect_uri" type="url" value="${config.redirect_uri}" placeholder="https://panel.example.com/login/oidc/callback" required></div>
          <div class="field"><label class="field-label" for="oidc-role-claim">Claim ról zespołu</label><input id="oidc-role-claim" name="role_claim" value="${config.role_claim}" placeholder="groups"><p class="field-help">Mapowanie dotyczy tylko istniejących członków zespołu resellera.</p></div>
          <div class="field field-full"><label class="field-label" for="oidc-role-map">Mapa grup → rola (JSON)</label><textarea id="oidc-role-map" name="role_map" rows="3" class="code-block" placeholder='{"openadmin-support":"support","openadmin-billing":"billing"}'>${config.role_map}</textarea></div>
        </div>
        <div class="field field-full"><label class="check-field"><input type="checkbox" name="enabled" value="1" ${config.enabled ? 'checked' : ''}> <span>Włącz logowanie SSO</span></label></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz SSO</button><button class="btn btn-secondary" type="submit" formaction="${A}/test">Sprawdź discovery</button></div>
      </form>`, { sub: config.enabled ? 'SSO włączone' : 'SSO wyłączone' })}
      ${card('Adres callback', kvList([['Panel', config.redirect_uri || '—'], ['Login', '/login/oidc'], ['Callback', '/login/oidc/callback'], ['Zakres', 'openid email profile']]))}
    `;
    return page(ctx, { title: 'SSO / OIDC', subtitle: 'Logowanie zespołu przez dostawcę tożsamości', body });
  });

  router.post(`${A}/config`, (ctx) => {
    const result = saveOidcConfig(ctx.body, ctx.user.username);
    return ctx.redirect(`${A}?flash=${encodeURIComponent(result.ok ? 'Konfiguracja SSO zapisana' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${A}/test`, async (ctx) => {
    try {
      const doc = await discover();
      return ctx.redirect(`${A}?flash=${encodeURIComponent(`Discovery OK: ${new URL(doc.issuer || oidcConfig().issuer).host}`)}`);
    } catch (error) {
      return ctx.redirect(`${A}?flash=${encodeURIComponent(`Discovery: ${error.message}`)}&type=error`);
    }
  });
}
