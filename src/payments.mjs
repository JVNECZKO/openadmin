// Reseller invoice payments. Stripe Checkout is implemented with plain HTTPS
// calls so the panel keeps its zero-dependency runtime. Secrets are encrypted
// with the panel key and never returned to the browser.
import { setting, setSetting, audit } from './db.mjs';
import { encryptSecret, decryptSecret } from './secrets.mjs';

const PREFIX = 'reseller_payments:';
const PROVIDERS = new Set(['manual', 'stripe']);

export function paymentConfig(reseller) {
  let stored = null;
  try { stored = JSON.parse(setting(`${PREFIX}${reseller}`, '') || 'null'); } catch { stored = null; }
  return {
    provider: PROVIDERS.has(stored?.provider) ? stored.provider : 'manual',
    stripe_secret_set: !!stored?.stripe_secret,
    stripe_mode: stored?.stripe_secret ? (decryptSecret(stored.stripe_secret)?.startsWith('sk_live_') ? 'live' : 'test') : '',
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
  setSetting(`${PREFIX}${reseller}`, JSON.stringify({ provider, stripe_secret: secret }));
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
