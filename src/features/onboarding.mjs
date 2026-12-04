// Guided first-ten-minutes flow with a real starter page.
import fs from 'node:fs';
import path from 'node:path';
import { get, run, setting, audit } from '../db.mjs';
import { html as h, e } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, badge, alert, kvList, btn } from '../ui/components.mjs';
import { icon } from '../ui/icons.mjs';
import { visibleDomains } from '../core/access.mjs';
import { userHome } from '../paths.mjs';

const A = '/user/start';

function hasLanding(domain) {
  if (!domain?.docroot) return false;
  return ['index.php', 'index.html', 'index.htm'].some((name) => {
    try { return fs.existsSync(path.join(domain.docroot, name)); } catch { return false; }
  });
}

function starterHtml(ctx, domain) {
  const brand = setting('brand_name', 'OpenAdmin');
  return `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(brand)} — start</title><meta name="description" content="Strona startowa utworzona w panelu ${e(brand)}">
<style>
.start-main{max-width:760px;margin:0 auto;padding:64px 24px;font-family:system-ui,sans-serif;background:#f5f7fa;color:#142033}
.start-kicker{font-size:12px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:#0a6daa}
.start-main h1{font-size:clamp(2rem,6vw,4rem);line-height:1.02;margin:16px 0}
.start-lead{font-size:1.15rem;line-height:1.7;color:#526070}
.start-actions{margin-top:24px}
.start-btn{display:inline-block;background:#0a6daa;color:#fff;padding:12px 18px;border-radius:8px;text-decoration:none}
.start-link{display:inline-block;margin-left:8px;padding:12px 18px;color:#0a6daa;text-decoration:none}
.start-foot{margin-top:48px;font-size:.85rem;color:#7b8794}
</style></head>
<body><main class="start-main">
<p class="start-kicker">${e(brand)}</p>
<h1>Twoja strona jest gotowa.</h1>
<p class="start-lead">To realny plik <code>index.html</code> w katalogu <code>${e(domain.name)}</code>. Podmień go na własną treść w menedżerze plików albo zainstaluj WordPressa z katalogu aplikacji.</p>
<p class="start-actions"><a class="start-btn" href="https://${e(domain.name)}/">Otwórz stronę</a><a class="start-link" href="/user/files?path=${encodeURIComponent(domain.docroot || '/')}">Edytuj pliki</a></p>
<p class="start-foot">Utworzono w OpenAdmin dla ${e(ctx.user.username)} · ${new Date().toISOString().slice(0, 10)}</p>
</main></body></html>`;
}

export function register(router) {
  router.get(A, (ctx) => {
    const domains = visibleDomains(ctx.user);
    const domain = domains[0] || null;
    const siteReady = domain ? hasLanding(domain) : false;
    const mailboxes = Number(get('SELECT COUNT(*) n FROM email_accounts WHERE domain IN (SELECT name FROM domains WHERE user_id = ?)', ctx.user.id).n) || 0;
    const backups = Number(get('SELECT COUNT(*) n FROM backups WHERE user_id = ?', ctx.user.id).n) || 0;
    const ssl = domain ? !!domain.ssl : false;
    const steps = [
      { key: 'domain', done: !!domain, label: 'Domena', detail: domain ? domain.name : 'Najpierw dodaj domenę, do której przypniesz stronę.', href: '/user/domains/create' },
      { key: 'site', done: siteReady, label: 'Działająca strona', detail: siteReady ? 'Strona ma plik startowy.' : 'Utwórz realny plik startowy w katalogu domeny.', href: '#site' },
      { key: 'mail', done: mailboxes > 0, label: 'Skrzynka e-mail', detail: mailboxes ? `${mailboxes} skrzynek w panelu.` : 'Utwórz skrzynkę, aby odbierać pocztę.', href: domain ? `/user/email/create?domain=${encodeURIComponent(domain.name)}` : '/user/email' },
      { key: 'ssl', done: ssl, label: 'SSL', detail: ssl ? 'Certyfikat aktywny.' : 'Włącz certyfikat dla domeny.', href: domain ? `/user/ssl?domain=${encodeURIComponent(domain.name)}` : '/user/ssl' },
      { key: 'backup', done: backups > 0, label: 'Pierwsza kopia', detail: backups ? `${backups} kopii w historii.` : 'Zrób kopię przed publikacją.', href: '/user/backups' },
    ];
    const done = steps.filter((step) => step.done).length;
    const body = h`
      ${alert('To prowadzony start: każdy krok otwiera prawdziwą operację. Utworzenie strony zapisze realny plik index.html — nie tworzymy fikcyjnego demo.', 'info')}
      ${card('Pierwsze 10 minut', h`
        <div class="spread mb-12"><strong>${done} z ${steps.length} gotowe</strong>${badge(done === steps.length ? 'gotowe' : 'krok po kroku', done === steps.length ? 'ok' : 'brand')}</div>
        <div class="stack">${steps.map((step, index) => h`<div class="service-row">
          <span class="service-dot ${step.done ? 'on' : 'off'}"></span>
          <div class="u-s14"><strong>${index + 1}. ${step.label}</strong><div class="small muted">${step.detail}</div></div>
          ${step.done ? badge('gotowe', 'ok') : h`<a class="btn btn-secondary btn-sm" href="${step.href}">${icon('arrowRight', { size: 14 })} Otwórz</a>`}
        </div>`)}</div>
      `, { sub: 'Domena → strona → poczta → SSL → kopia' })}
      ${domain && !siteReady ? card('Utwórz stronę startową', h`
        <p class="small muted">Zapisze <code>index.html</code> w katalogu <strong>${domain.docroot}</strong>. Istniejące pliki nie zostaną nadpisane.</p>
        <form method="post" action="${A}/site" class="inline mt-12"><input type="hidden" name="_csrf" value="${ctx.csrf}"><input type="hidden" name="domain_id" value="${domain.id}"><button class="btn btn-primary" type="submit">${icon('rocket', { size: 16 })} Utwórz stronę startową</button></form>
      `) : ''}
      ${domain && siteReady ? card('Twoja strona', h`${kvList([['Adres', h`<a class="link" href="https://${domain.name}/">https://${domain.name}/</a>`], ['Katalog', h`<code>${domain.docroot}</code>`], ['SSL', domain.ssl ? badge('aktywny', 'ok') : badge('do włączenia', 'warn')]])}<a class="btn btn-secondary btn-sm mt-12" href="/user/files?path=${encodeURIComponent(domain.docroot || '/')}">Edytuj pliki</a>`) : ''}
      ${!domain ? alert('Nie masz jeszcze domeny. Krok 1 otworzy kreator domeny; po dodaniu wróć tutaj.', 'warn') : ''}
    `;
    return page(ctx, { title: 'Pierwsze 10 minut', subtitle: 'Od pustego konta do działającej strony', body, actions: [btn('Pomiń i przejdź do pulpitu', { href: '/user', variant: 'ghost' })] });
  });

  router.post(`${A}/site`, (ctx) => {
    const domain = get('SELECT * FROM domains WHERE id = ? AND user_id = ?', Number(ctx.body.domain_id), ctx.user.id);
    if (!domain) return ctx.redirect(`${A}?flash=Nie%20znaleziono%20domeny&type=error`);
    const home = path.resolve(userHome(ctx.user.username));
    const docroot = path.resolve(domain.docroot || '');
    if (!domain.docroot || (docroot !== home && !docroot.startsWith(home + path.sep))) {
      return ctx.redirect(`${A}?flash=Nieprawid%C5%82owy%20katalog%20domeny&type=error`);
    }
    if (hasLanding(domain)) return ctx.redirect(`${A}?flash=Strona%20ju%C5%BC%20istnieje`);
    try {
      fs.mkdirSync(domain.docroot, { recursive: true });
      const target = path.join(domain.docroot, 'index.html');
      fs.writeFileSync(target, starterHtml(ctx, domain), { mode: 0o644 });
      run("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", `onboarding_demo:${ctx.user.username}`, new Date().toISOString());
      // The audit table is optional in some embedded installs; never fail the real write for it.
      try { audit(ctx.user.username, ctx.user.level, 'onboarding.site', domain.name, ctx.ip); } catch { /* ignore */ }
      return ctx.redirect(`${A}?flash=Strona%20startowa%20utworzona`);
    } catch (error) {
      return ctx.redirect(`${A}?flash=${encodeURIComponent(error.message)}&type=error`);
    }
  });
}
