// Reseller invoice payments. Stripe Checkout is implemented with plain HTTPS
// calls so the panel keeps its zero-dependency runtime. Secrets are encrypted
// with the panel key and never returned to the browser.
import { setting, setSetting, audit } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';

const PREFIX = 'reseller_payments:';
const PROVIDERS = new Set(['manual', 'stripe', 'paypal']);

export function paymentConfig(reseller) {
  let stored = null;
  try { stored = JSON.parse(setting(`${PREFIX}${reseller}`, '') || 'null'); } catch { stored = null; }
  return {
    provider: PROVIDERS.has(stored?.provider) ? stored.provider : 'manual',
    stripe_secret_set: !!stored?.stripe_secret,
    stripe_mode: stored?.stripe_secret ? (decryptSecret(stored.stripe_secret)?.startsWith('sk_live_') ? 'live' : 'test') : '',
    paypal_client_id: String(stored?.paypal_client_id || ''),
    paypal_secret_set: !!stored?.paypal_secret,
    paypal_mode: String(stored?.paypal_mode || 'sandbox'),
  };
}

export function savePaymentConfig(reseller, input = {}, actor = reseller) {
  const provider = String(input.provider || 'manual');
  if (!PROVIDERS.has(provider)) return { ok: false, error: 'Nieobsługiwany dostawca płatności' };
  const existing = (() => { try { return JSON.parse(setting(`${PREFIX}${reseller}`, '') || 'null'); } catch { return null; } })();
  let secret = existing?.stripe_secret || '';
  const incoming = String(input.stripe_secret || '').trim();
  if (incoming) {
    if (!/^sk_(?:test|live)_[A-Za-z0-9_]{16,}$/.test(incoming)) return { ok: false, error: 'Klucz Stripe musi zaczynać się od sk_test_ lub sk_live_' };
    secret = encryptSecret(incoming);
  }
  if (provider === 'stripe' && !secret) return { ok: false, error: 'Dodaj tajny klucz Stripe, aby włączyć płatności online' };
  const clientId = String(input.paypal_client_id || existing?.paypal_client_id || '').trim();
  const paypalIncoming = String(input.paypal_secret || '').trim();
  let paypalSecret = existing?.paypal_secret || '';
  if (paypalIncoming) paypalSecret = encryptSecret(paypalIncoming);
  const paypalMode = input.paypal_mode === 'live' ? 'live' : 'sandbox';
  if (provider === 'paypal') {
    if (!/^[A-Za-z0-9_-]{16,}$/.test(clientId)) return { ok: false, error: 'Podaj Client ID aplikacji PayPal' };
    if (!paypalSecret) return { ok: false, error: 'Dodaj Secret aplikacji PayPal, aby włączyć płatności' };
  }
  setSetting(`${PREFIX}${reseller}`, JSON.stringify({ provider, stripe_secret: secret, paypal_client_id: clientId, paypal_secret: paypalSecret, paypal_mode: paypalMode }));
  try { audit(actor, 'reseller', 'payments.configure', provider, ''); } catch { /* best effort */ }
  return { ok: true };
}

export function stripeSecret(reseller) {
  try {
    const stored = JSON.parse(setting(`${PREFIX}${reseller}`, '') || 'null');
    return decryptSecret(stored?.stripe_secret || '') || '';
  } catch { return ''; }
}

/** Create a hosted Stripe Checkout session for one invoice. */
export async function createStripeCheckout({ secret, invoice, successUrl, cancelUrl, customerEmail = '', fetchImpl = fetch }) {
  if (!/^sk_(?:test|live)_/.test(String(secret || ''))) return { ok: false, error: 'Brak poprawnego klucza Stripe' };
  if (!invoice || !Number.isInteger(Number(invoice.amount_cents)) || Number(invoice.amount_cents) <= 0) return { ok: false, error: 'Nieprawidłowa kwota faktury' };
  const currency = String(invoice.currency || 'PLN').toLowerCase();
  if (!/^[a-z]{3}$/.test(currency)) return { ok: false, error: 'Nieprawidłowa waluta' };
  const body = new URLSearchParams({
    mode: 'payment',
    'line_items[0][quantity]': '1',
    'line_items[0][price_data][currency]': currency,
    'line_items[0][price_data][unit_amount]': String(Number(invoice.amount_cents)),
    'line_items[0][price_data][product_data][name]': `Faktura ${invoice.number}`,
    success_url: successUrl,
    cancel_url: cancelUrl,
    client_reference_id: String(invoice.id),
    'metadata[invoice_id]': String(invoice.id),
    'metadata[invoice_number]': String(invoice.number),
  });
  if (customerEmail) body.set('customer_email', customerEmail);
  let response;
  try {
    response = await fetchImpl('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  } catch (error) {
    return { ok: false, error: `Nie można połączyć się ze Stripe: ${error.message}` };
  }
  let data;
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok || !data.url) return { ok: false, error: data.error?.message || `Stripe HTTP ${response.status}` };
  return { ok: true, id: String(data.id || ''), url: String(data.url), amount_total: Number(data.amount_total), currency: String(data.currency || currency).toUpperCase() };
}

export async function retrieveStripeSession({ secret, sessionId, fetchImpl = fetch }) {
  if (!/^sk_(?:test|live)_/.test(String(secret || ''))) return { ok: false, error: 'Brak poprawnego klucza Stripe' };
  if (!/^cs_(?:test|live)_[A-Za-z0-9_]{8,}$/.test(String(sessionId || ''))) return { ok: false, error: 'Nieprawidłowy identyfikator sesji Stripe' };
  let response;
  try {
    response = await fetchImpl(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Authorization: `Bearer ${secret}` },
    });
  } catch (error) { return { ok: false, error: `Nie można połączyć się ze Stripe: ${error.message}` }; }
  let data;
  try { data = await response.json(); } catch { data = {}; }
  if (!response.ok) return { ok: false, error: data.error?.message || `Stripe HTTP ${response.status}` };
  return { ok: true, session: data };
}

/** A payment is accepted only when Stripe confirms the exact invoice and amount. */
export function reconcileStripeSession(invoice, session) {
  if (!invoice || !session) return { ok: false, error: 'Brak danych płatności' };
  if (session.payment_status !== 'paid') return { ok: false, error: 'Płatność nie została jeszcze potwierdzona' };
  if (String(session.metadata?.invoice_id || '') !== String(invoice.id)) return { ok: false, error: 'Sesja dotyczy innej faktury' };
  if (Number(session.amount_total) !== Number(invoice.amount_cents)) return { ok: false, error: 'Kwota płatności nie zgadza się z fakturą' };
  if (String(session.currency || '').toUpperCase() !== String(invoice.currency || '').toUpperCase()) return { ok: false, error: 'Waluta płatności nie zgadza się z fakturą' };
  return { ok: true, reference: String(session.id || '') };
}


export function paypalCredentials(reseller) {
  try {
    const stored = JSON.parse(setting(`${PREFIX}${reseller}`, '') || 'null') || {};
    return {
      clientId: String(stored.paypal_client_id || ''),
      secret: decryptSecret(stored.paypal_secret || '') || '',
      mode: stored.paypal_mode === 'live' ? 'live' : 'sandbox',
    };
  } catch { return { clientId: '', secret: '', mode: 'sandbox' }; }
}

async function paypalToken({ clientId, secret, mode, fetchImpl }) {
  const base = mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
  const auth = Buffer.from(`${clientId}:${secret}`).toString('base64');
  const response = await fetchImpl(`${base}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || `PayPal HTTP ${response.status}`);
  return { token: data.access_token, base };
}

/** Create a PayPal order for one invoice; the caller stores the returned id. */
export async function createPayPalOrder({ clientId, secret, mode = 'sandbox', invoice, returnUrl, cancelUrl, fetchImpl = fetch }) {
  if (!/^[A-Za-z0-9_-]{16,}$/.test(String(clientId || ''))) return { ok: false, error: 'Brak Client ID PayPal' };
  if (!secret) return { ok: false, error: 'Brak Secret PayPal' };
  if (!invoice || Number(invoice.amount_cents) <= 0) return { ok: false, error: 'Nieprawidłowa kwota faktury' };
  try {
    const { token, base } = await paypalToken({ clientId, secret, mode, fetchImpl });
    const currency = String(invoice.currency || 'PLN').toUpperCase();
    const value = (Number(invoice.amount_cents) / 100).toFixed(2);
    const response = await fetchImpl(`${base}/v2/checkout/orders`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: String(invoice.id),
          custom_id: String(invoice.id),
          description: `Faktura ${invoice.number}`,
          amount: { currency_code: currency, value },
        }],
        application_context: { return_url: returnUrl, cancel_url: cancelUrl, user_action: 'PAY_NOW' },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.id) return { ok: false, error: data.message || data.error_description || `PayPal HTTP ${response.status}` };
    const approve = (data.links || []).find((link) => link.rel === 'approve' || link.rel === 'payer-action');
    if (!approve?.href) return { ok: false, error: 'PayPal nie zwrócił linku zatwierdzenia' };
    return { ok: true, id: String(data.id), url: String(approve.href) };
  } catch (error) { return { ok: false, error: error.message || 'PayPal nie odpowiada' }; }
}

export async function capturePayPalOrder({ clientId, secret, mode = 'sandbox', orderId, fetchImpl = fetch }) {
  if (!/^[A-Za-z0-9_-]{8,}$/.test(String(orderId || ''))) return { ok: false, error: 'Nieprawidłowy identyfikator zlecenia PayPal' };
  try {
    const { token, base } = await paypalToken({ clientId, secret, mode, fetchImpl });
    const response = await fetchImpl(`${base}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: '{}',
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, error: data.message || data.error_description || `PayPal HTTP ${response.status}` };
    const capture = data.purchase_units?.[0]?.payments?.captures?.[0] || null;
    return { ok: true, order: data, capture };
  } catch (error) { return { ok: false, error: error.message || 'PayPal nie odpowiada' }; }
}

export function reconcilePayPalCapture(invoice, capture) {
  if (!capture) return { ok: false, error: 'Brak potwierdzenia płatności PayPal' };
  if (String(capture.status || '').toUpperCase() !== 'COMPLETED') return { ok: false, error: 'Płatność PayPal nie została ukończona' };
  if (String(capture.custom_id || '') !== String(invoice.id)) return { ok: false, error: 'Płatność dotyczy innej faktury' };
  if (Math.round(Number(capture.amount?.value) * 100) !== Number(invoice.amount_cents)) return { ok: false, error: 'Kwota PayPal nie zgadza się z fakturą' };
  if (String(capture.amount?.currency_code || '').toUpperCase() !== String(invoice.currency || '').toUpperCase()) return { ok: false, error: 'Waluta PayPal nie zgadza się z fakturą' };
  return { ok: true, reference: String(capture.id || '') };
}
