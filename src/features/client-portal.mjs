// White-label customer portal for reseller customers, plus reseller billing.
import { all, run, nowIso } from '../db.mjs';
import { VERSION } from '../config.mjs';
import { html as h, e, formatBytes, formatDate } from '../util.mjs';
import { page } from '../ui/respond.mjs';
import { card, table, badge, alert, emptyState } from '../ui/components.mjs';
import {
  brandFor, saveBrand, customerScope, invoicesForUser, invoicesForReseller,
  invoiceStatus, money, createInvoice, markInvoicePaid, CURRENCIES,
  setInvoicePayment, paymentInvoiceForUser, markInvoicePaidByCustomer, unpaidStripeInvoices,
} from '../clientportal.mjs';
import { paymentConfig, savePaymentConfig, stripeSecret, createStripeCheckout, retrieveStripeSession, reconcileStripeSession, paypalCredentials, createPayPalOrder, capturePayPalOrder, reconcilePayPalCapture } from '../payments.mjs';
import { parseBankCsv, reconcileBankRows } from '../bankreconcile.mjs';
import { canTeam } from '../team.mjs';

const R = '/reseller/billing';

function portalShell(user, brand, body, { title = 'Portal klienta' } = {}) {
  const logo = brand.logo
    ? h`<img class="portal-logo" src="${brand.logo}" alt="${brand.name}" width="38" height="38">`
    : h`<span class="portal-mark">${brand.name.slice(0, 1).toUpperCase()}</span>`;
  return h`<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(title)} · ${e(brand.name)}</title><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/app.css?v=${VERSION}"></head>
<body class="app-body portal-body"><header class="portal-header"><a class="portal-brand" href="/portal">${logo}<span><strong>${brand.name}</strong><small>Portal klienta</small></span></a><nav class="portal-actions"><a class="link" href="/status">Status usług</a><a class="link" href="/user">Panel techniczny</a><a class="link" href="/user/tickets">Wszystkie zgłoszenia</a></nav></header>
<main class="portal-main">${body}</main><footer class="portal-footer"><span>${brand.footer || `${brand.name} · obsługa klienta`}</span>${brand.support_email ? h`<a class="link" href="mailto:${brand.support_email}">${brand.support_email}</a>` : ''}<span class="small muted">Bezpieczne połączenie · ${new Date().getFullYear()}</span></footer></body></html>`;
}

function invoiceBadge(invoice) {
  const status = invoiceStatus(invoice);
  const map = { paid: ['opłacona', 'ok'], overdue: ['zaległa', 'danger'], unpaid: ['do zapłaty', 'warn'] };
  return badge(map[status][0], map[status][1]);
}

function portalBody(ctx, brand) {
  const user = ctx.user;
  const domains = all('SELECT name, ssl, status, disk_mb FROM domains WHERE user_id = ? ORDER BY name', user.id);
  const invoices = invoicesForUser(user.id);
  const tickets = all('SELECT * FROM tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT 8', user.id);
  const open = tickets.filter((t) => t.status !== 'closed').length;
  return h`
    <section class="portal-hero">
      <span class="badge badge-brand">${brand.name}</span>
      <h1>Twoje usługi hostingowe</h1>
      <p class="muted">Domeny, faktury i zgłoszenia w jednym miejscu. Panel techniczny otworzysz z menu powyżej.</p>
    </section>
    <div class="portal-grid">
      <section class="portal-card">
        <div class="spread"><h2>Twoje usługi</h2><span class="small muted">${domains.length} ${domains.length === 1 ? 'domena' : 'domen'}</span></div>
        ${domains.length ? table({
          columns: [
            { label: 'Domena', render: (d) => h`<span class="cell-strong">${d.name}</span><span class="cell-sub">${d.status === 'active' ? 'aktywna' : d.status}</span>` },
            { label: 'SSL', render: (d) => d.ssl ? badge('włączony', 'ok') : badge('brak', 'muted') },
            { label: 'Dysk', render: (d) => formatBytes(d.disk_mb) },
          ],
          rows: domains,
          padded: false,
        }) : emptyState('Nie masz jeszcze domen.', { icon: 'globe' })}
      </section>
      <section class="portal-card">
        <div class="spread"><h2>Faktury</h2><span class="small muted">${invoices.length}</span></div>
        ${invoices.length ? h`<div class="portal-list">${invoices.map((invoice) => {
          const pay = paymentConfig(invoice.reseller);
          return h`<div class="portal-row"><div><strong>${invoice.number}</strong><span class="small muted">${formatDate(invoice.issued_at)}${invoice.due_at ? ` · termin ${formatDate(invoice.due_at)}` : ''}</span></div><div class="row">${invoiceBadge(invoice)}<strong>${money(invoice.amount_cents, invoice.currency)}</strong>${invoice.status !== 'paid' && pay.provider === 'stripe' ? h`<form method="post" action="/portal/invoices/${invoice.id}/pay" class="inline"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-primary btn-sm" type="submit">Zapłać online</button></form>` : invoice.status !== 'paid' && pay.provider === 'paypal' ? h`<form method="post" action="/portal/invoices/${invoice.id}/paypal" class="inline"><input type="hidden" name="_csrf" value="${ctx.csrf}"><button class="btn btn-primary btn-sm" type="submit">Zapłać PayPal</button></form>` : ''}</div></div>`;
        })}</div>` : emptyState('Brak faktur.', { icon: 'archive' })}
        ${brand.payment_instructions ? h`<p class="small muted mt-12">${brand.payment_instructions}</p>` : ''}
      </section>
    </div>
    <section class="portal-card">
      <div class="spread"><h2>Zgłoszenia</h2><span class="small muted">${open} otwarte</span></div>
      <form method="post" action="/portal/tickets" class="oa-form portal-ticket-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="form-grid">
          <div class="field"><label class="field-label" for="pt-subject">Temat</label><input id="pt-subject" name="subject" maxlength="160" required></div>
          <div class="field"><label class="field-label" for="pt-dept">Dział</label><select id="pt-dept" name="department"><option value="support">Wsparcie techniczne</option><option value="billing">Rozliczenia</option><option value="sales">Sprzedaż</option></select></div>
        </div>
        <div class="field"><label class="field-label" for="pt-message">Opis</label><textarea id="pt-message" name="message" rows="4" required maxlength="4000"></textarea></div>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Wyślij zgłoszenie</button></div>
      </form>
      ${tickets.length ? h`<div class="portal-list mt-18">${tickets.map((ticket) => h`<div class="portal-row"><div><strong>#${ticket.id} · ${ticket.subject}</strong><span class="small muted">${formatDate(ticket.created_at)} · ${ticket.department}</span></div>${badge(ticket.status, ticket.status === 'closed' ? 'muted' : ticket.status === 'answered' ? 'ok' : 'warn')}</div>`)}</div>` : h`<p class="small muted mt-12">Brak zgłoszeń. Pierwsze możesz wysłać powyżej.</p>`}
    </section>`;
}

function requestOrigin(ctx) {
  const host = String(ctx.req.headers.host || '').replace(/[^A-Za-z0-9.:[\]-]/g, '');
  return `${ctx.secure ? 'https' : 'http'}://${host}`;
}

export function register(router) {
  router.get('/portal', (ctx) => {
    if (!ctx.user) return ctx.redirect('/login?next=%2Fportal');
    const owner = ctx.user.owner || ctx.user.username;
    const brand = brandFor(owner);
    const flash = ctx.query.flash ? h`<div class="flash flash-${ctx.query.type === 'error' ? 'error' : 'ok'}" role="status">${e(String(ctx.query.flash))}</div>` : '';
    return { status: 200, html: portalShell(ctx.user, brand, h`${flash}${portalBody(ctx, brand)}`) };
  });

  router.post('/portal/tickets', (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    const subject = String(ctx.body.subject || '').trim().slice(0, 160);
    const message = String(ctx.body.message || '').trim().slice(0, 4000);
    const department = ['support', 'billing', 'sales'].includes(ctx.body.department) ? ctx.body.department : 'support';
    if (!subject || !message) return ctx.redirect('/portal?flash=Podaj%20temat%20i%20opis&type=error');
    const ticket = run(`INSERT INTO tickets(user_id,username,subject,department,priority,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`, ctx.user.id, ctx.user.username, subject, department, 'normal', 'open', nowIso(), nowIso());
    run('INSERT INTO ticket_messages(ticket_id,author,level,body,created_at) VALUES(?,?,?,?,?)', Number(ticket.lastInsertRowid), ctx.user.username, 'user', message, nowIso());
    return ctx.redirect('/portal?flash=Zg%C5%82oszenie%20wys%C5%82ane');
  });

  router.post('/portal/invoices/:id/pay', async (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    const invoice = paymentInvoiceForUser(ctx.user.id, ctx.params.id);
    if (!invoice) return ctx.redirect('/portal?flash=Nie%20znaleziono%20faktury&type=error');
    if (invoice.status === 'paid') return ctx.redirect('/portal?flash=Faktura%20jest%20ju%C5%BC%20op%C5%82acona');
    const config = paymentConfig(invoice.reseller);
    if (config.provider !== 'stripe') return ctx.redirect('/portal?flash=P%C5%82atno%C5%9B%C4%87%20online%20nie%20jest%20w%C5%82%C4%85czona&type=error');
    const secret = stripeSecret(invoice.reseller);
    const origin = requestOrigin(ctx);
    const checkout = await createStripeCheckout({
      secret,
      invoice,
      customerEmail: ctx.user.email || '',
      successUrl: `${origin}/portal/payments/return?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/portal?payment=cancelled`,
    });
    if (!checkout.ok) return ctx.redirect('/portal?flash=' + encodeURIComponent(checkout.error) + '&type=error');
    setInvoicePayment(invoice.id, { provider: 'stripe', ref: checkout.id, url: checkout.url });
    return ctx.redirect(checkout.url);
  });

  router.post('/portal/invoices/:id/paypal', async (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    const invoice = paymentInvoiceForUser(ctx.user.id, ctx.params.id);
    if (!invoice) return ctx.redirect('/portal?flash=Nie%20znaleziono%20faktury&type=error');
    if (invoice.status === 'paid') return ctx.redirect('/portal?flash=Faktura%20jest%20ju%C5%BC%20op%C5%82acona');
    if (paymentConfig(invoice.reseller).provider !== 'paypal') return ctx.redirect('/portal?flash=PayPal%20nie%20jest%20w%C5%82%C4%85czony&type=error');
    const creds = paypalCredentials(invoice.reseller);
    const origin = requestOrigin(ctx);
    const order = await createPayPalOrder({ ...creds, invoice, returnUrl: `${origin}/portal/payments/paypal/return`, cancelUrl: `${origin}/portal?payment=cancelled` });
    if (!order.ok) return ctx.redirect('/portal?flash=' + encodeURIComponent(order.error) + '&type=error');
    setInvoicePayment(invoice.id, { provider: 'paypal', ref: order.id, url: order.url });
    return ctx.redirect(order.url);
  });

  router.get('/portal/payments/paypal/return', async (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    const orderId = String(ctx.query.token || ctx.query.orderId || '');
    if (!orderId) return ctx.redirect('/portal?flash=Brak%20identyfikatora%20PayPal&type=error');
    const invoice = all('SELECT * FROM invoices WHERE user_id = ? AND payment_ref = ?', ctx.user.id, orderId)[0];
    if (!invoice) return ctx.redirect('/portal?flash=Nie%20znaleziono%20p%C5%82atno%C5%9Bci&type=error');
    const captured = await capturePayPalOrder({ ...paypalCredentials(invoice.reseller), orderId });
    if (!captured.ok) return ctx.redirect('/portal?flash=' + encodeURIComponent(captured.error) + '&type=error');
    const reconciled = reconcilePayPalCapture(invoice, captured.capture);
    if (!reconciled.ok) return ctx.redirect('/portal?flash=' + encodeURIComponent(reconciled.error) + '&type=error');
    markInvoicePaidByCustomer(ctx.user.id, invoice.id, orderId);
    return ctx.redirect('/portal?flash=Dzi%C4%99kujemy%2C%20PayPal%20potwierdzony');
  });

  router.get('/portal/payments/return', async (ctx) => {
    if (!ctx.user) return ctx.redirect('/login');
    const sessionId = String(ctx.query.session_id || '');
    if (!sessionId) return ctx.redirect('/portal?flash=Brak%20identyfikatora%20p%C5%82atno%C5%9Bci&type=error');
    const invoice = all('SELECT * FROM invoices WHERE user_id = ? AND payment_ref = ?', ctx.user.id, sessionId)[0];
    if (!invoice) return ctx.redirect('/portal?flash=Nie%20znaleziono%20p%C5%82atno%C5%9Bci&type=error');
    const retrieved = await retrieveStripeSession({ secret: stripeSecret(invoice.reseller), sessionId });
    if (!retrieved.ok) return ctx.redirect('/portal?flash=' + encodeURIComponent(retrieved.error) + '&type=error');
    const reconciled = reconcileStripeSession(invoice, retrieved.session);
    if (!reconciled.ok) return ctx.redirect('/portal?flash=' + encodeURIComponent(reconciled.error) + '&type=error');
    markInvoicePaidByCustomer(ctx.user.id, invoice.id, sessionId);
    return ctx.redirect('/portal?flash=Dzi%C4%99kujemy%2C%20p%C5%82atno%C5%9B%C4%87%20potwierdzona');
  });
}

export function registerResellerBilling(router) {
  router.get(R, (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const customers = customerScope(ctx.user.username);
    const invoices = invoicesForReseller(ctx.user.username);
    const brand = brandFor(ctx.user.username);
    const payments = paymentConfig(ctx.user.username);
    const body = h`
      <div class="grid grid-2">
        ${card('Marka portalu klienta', h`<form method="post" action="${R}/branding" class="oa-form">
          <input type="hidden" name="_csrf" value="${ctx.csrf}">
          <div class="form-grid">
            <div class="field"><label class="field-label" for="pb-name">Nazwa marki</label><input id="pb-name" name="name" value="${brand.name}" maxlength="60" required></div>
            <div class="field"><label class="field-label" for="pb-logo">Logo (URL lub /ścieżka)</label><input id="pb-logo" name="logo" value="${brand.logo}" maxlength="500"></div>
            <div class="field"><label class="field-label" for="pb-email">E-mail wsparcia</label><input id="pb-email" name="support_email" type="email" value="${brand.support_email}"></div>
            <div class="field"><label class="field-label" for="pb-accent">Kolor akcentu (HEX)</label><input id="pb-accent" name="accent" value="${brand.accent}" placeholder="#0a6daa"></div>
          </div>
          <div class="field"><label class="field-label" for="pb-payment">Instrukcja płatności</label><textarea id="pb-payment" name="payment_instructions" rows="3" maxlength="500">${brand.payment_instructions}</textarea></div>
          <div class="field"><label class="field-label" for="pb-footer">Stopka portalu</label><input id="pb-footer" name="footer" value="${brand.footer}" maxlength="300"></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz markę</button><a class="btn btn-secondary" href="/portal">Podgląd portalu</a><a class="btn btn-ghost" href="/login?reseller=${encodeURIComponent(ctx.user.username)}" target="_blank" rel="noopener">Podgląd logowania</a></div>
        </form>`, { sub: 'Klient widzi nazwę, logo, wsparcie i instrukcje płatności.' })}
        ${card('Płatności online', h`<form method="post" action="${R}/payments" class="oa-form">
          <input type="hidden" name="_csrf" value="${ctx.csrf}">
          <div class="form-grid">
            <div class="field"><label class="field-label" for="pay-provider">Dostawca</label><select id="pay-provider" name="provider"><option value="manual" ${payments.provider === 'manual' ? 'selected' : ''}>Ręczne oznaczanie</option><option value="stripe" ${payments.provider === 'stripe' ? 'selected' : ''}>Stripe Checkout</option><option value="paypal" ${payments.provider === 'paypal' ? 'selected' : ''}>PayPal</option></select></div>
            <div class="field"><label class="field-label" for="pay-secret">Tajny klucz Stripe</label><input id="pay-secret" name="stripe_secret" type="password" placeholder="${payments.stripe_secret_set ? 'klucz zapisany — wpisz nowy, aby zmienić' : 'sk_test_… lub sk_live_…'}" autocomplete="new-password"></div>
            <div class="field"><label class="field-label" for="paypal-id">PayPal Client ID</label><input id="paypal-id" name="paypal_client_id" value="${payments.paypal_client_id}" placeholder="A…"></div>
            <div class="field"><label class="field-label" for="paypal-secret">PayPal Secret</label><input id="paypal-secret" name="paypal_secret" type="password" placeholder="${payments.paypal_secret_set ? 'sekret zapisany — wpisz nowy, aby zmienić' : 'Secret aplikacji PayPal'}" autocomplete="new-password"></div>
            <div class="field"><label class="field-label" for="paypal-mode">Tryb PayPal</label><select id="paypal-mode" name="paypal_mode"><option value="sandbox" ${payments.paypal_mode === 'sandbox' ? 'selected' : ''}>Sandbox</option><option value="live" ${payments.paypal_mode === 'live' ? 'selected' : ''}>Live</option></select></div>
          </div>
          <p class="small muted">Klucz jest szyfrowany w bazie i nigdy nie wraca do przeglądarki. Płatność tworzy Checkout Session; faktura zostaje opłacona po potwierdzeniu przez Stripe.</p>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Zapisz płatności</button>${payments.provider === 'stripe' ? h`<button class="btn btn-secondary" type="submit" formaction="${R}/reconcile">Synchronizuj płatności</button>` : ''}</div>
        </form>`, { sub: payments.stripe_secret_set ? `Stripe ${payments.stripe_mode || ''} · klucz skonfigurowany` : 'Klucz Stripe nie jest skonfigurowany' })}
        ${card('Nowa faktura', h`${!customers.length ? alert('Najpierw dodaj klienta.', 'warn') : h`<form method="post" action="${R}/invoices" class="oa-form">
          <input type="hidden" name="_csrf" value="${ctx.csrf}">
          <div class="form-grid">
            <div class="field"><label class="field-label" for="inv-user">Klient</label><select id="inv-user" name="user_id">${customers.map((u) => h`<option value="${u.id}">${u.username} · ${u.email || 'bez e-maila'}</option>`)}</select></div>
            <div class="field"><label class="field-label" for="inv-amount">Kwota</label><input id="inv-amount" name="amount" type="number" min="0.01" step="0.01" required placeholder="49.00"></div>
            <div class="field"><label class="field-label" for="inv-currency">Waluta</label><select id="inv-currency" name="currency">${CURRENCIES.map((c) => h`<option>${c}</option>`)}</select></div>
            <div class="field"><label class="field-label" for="inv-due">Termin płatności</label><input id="inv-due" name="due_at" type="date"></div>
          </div>
          <div class="field"><label class="field-label" for="inv-note">Opis</label><input id="inv-note" name="note" maxlength="500" placeholder="Hosting — abonament miesięczny"></div>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Wystaw fakturę</button></div>
        </form>`}`, { sub: 'Faktura trafia do portalu wybranego klienta.' })}
      </div>
      ${card('Faktury klientów', invoices.length ? table({
        columns: [
          { label: 'Numer', render: (i) => h`<span class="cell-strong">${i.number}</span><span class="cell-sub">${i.username}</span>` },
          { label: 'Kwota', render: (i) => money(i.amount_cents, i.currency) },
          { label: 'Status', render: (i) => invoiceBadge(i) },
          { label: 'Termin', render: (i) => i.due_at ? formatDate(i.due_at) : '—' },
        ],
        rows: invoices,
        actions: [{ label: 'Oznacz opłaconą', form: (i) => `${R}/invoices/${i.id}/paid`, icon: 'check', confirm: (i) => `Oznaczyć ${i.number} jako opłaconą?` }],
        empty: 'Brak faktur.',
      }) : emptyState('Nie wystawiłeś jeszcze faktur.', { icon: 'archive' }), { padded: false, sub: `${invoices.length} faktur` })}
      ${card('Reconciliation przelewów', h`<form method="post" action="${R}/bank" class="oa-form">
        <input type="hidden" name="_csrf" value="${ctx.csrf}">
        <div class="field"><label class="field-label" for="bank-csv">CSV wyciągu (amount/kwota, currency/waluta, reference/tytuł)</label><textarea id="bank-csv" name="csv" rows="6" class="code-block" placeholder="amount,currency,reference\n49.00,PLN,FV/2026/ABCD"></textarea></div>
        <div class="form-actions"><button class="btn btn-secondary" type="submit">Dopasuj przelewy</button></div>
      </form>`, { sub: 'Dopasowuje numer faktury, kwotę i walutę; nie usuwa ani nie tworzy faktur' })}`;
    return page(ctx, { title: 'Portal klienta i faktury', subtitle: 'Biała marka, faktury i obsługa klientów', body, counts: null });
  });

  router.post(`${R}/branding`, (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const result = saveBrand(ctx.user.username, ctx.body, ctx.user.username);
    return ctx.redirect(`${R}?flash=${encodeURIComponent(result.ok ? 'Marka portalu zapisana' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${R}/payments`, (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const result = savePaymentConfig(ctx.user.username, ctx.body, ctx.user.username);
    return ctx.redirect(`${R}?flash=${encodeURIComponent(result.ok ? 'Płatności zapisane' : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${R}/reconcile`, async (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const secret = stripeSecret(ctx.user.username);
    if (!secret) return ctx.redirect(`${R}?flash=Stripe%20nie%20jest%20skonfigurowany&type=error`);
    let paid = 0; let checked = 0; const errors = [];
    for (const invoice of unpaidStripeInvoices(ctx.user.username)) {
      checked++;
      const retrieved = await retrieveStripeSession({ secret, sessionId: invoice.payment_ref });
      if (!retrieved.ok) { errors.push(`${invoice.number}: ${retrieved.error}`); continue; }
      const result = reconcileStripeSession(invoice, retrieved.session);
      if (result.ok) { markInvoicePaidByCustomer(invoice.user_id, invoice.id, invoice.payment_ref); paid++; }
    }
    const message = `Sprawdzono ${checked} faktur, opłacono ${paid}${errors.length ? `; błędy: ${errors.slice(0, 2).join('; ')}` : ''}`;
    return ctx.redirect(`${R}?flash=${encodeURIComponent(message)}${errors.length ? '&type=error' : ''}`);
  });

  router.post(`${R}/bank`, (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const parsed = parseBankCsv(ctx.body.csv);
    if (!parsed.ok) return ctx.redirect(`${R}?flash=${encodeURIComponent(parsed.error)}&type=error`);
    const open = invoicesForReseller(ctx.user.username).filter((invoice) => invoice.status !== 'paid');
    const { matched, unmatched } = reconcileBankRows(parsed.rows, open);
    for (const entry of matched) markInvoicePaid(ctx.user.username, entry.invoice.id);
    return ctx.redirect(`${R}?flash=${encodeURIComponent(`Dopasowano ${matched.length} faktur; bez dopasowania: ${unmatched.length}`)}`);
  });

  router.post(`${R}/invoices`, (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const amountCents = Math.round(Number(String(ctx.body.amount || '').replace(',', '.')) * 100);
    const result = createInvoice({ reseller: ctx.user.username, userId: ctx.body.user_id, amountCents, currency: ctx.body.currency, dueAt: ctx.body.due_at, note: ctx.body.note });
    return ctx.redirect(`${R}?flash=${encodeURIComponent(result.ok ? `Faktura ${result.number} wystawiona` : result.error)}${result.ok ? '' : '&type=error'}`);
  });

  router.post(`${R}/invoices/:id/paid`, (ctx) => {
    if (!canTeam(ctx.user, 'billing')) return ctx.redirect('/reseller?flash=Brak%20uprawnienia%20do%20faktur&type=error');
    const result = markInvoicePaid(ctx.user.username, ctx.params.id);
    return ctx.redirect(`${R}?flash=${encodeURIComponent(result.ok ? 'Faktura oznaczona jako opłacona' : result.error)}${result.ok ? '' : '&type=error'}`);
  });
}
