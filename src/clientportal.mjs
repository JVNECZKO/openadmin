// White-label reseller customer portal: branding, invoices and scoping.
import crypto from 'node:crypto';
import { all, get, run, nowIso, setting, setSetting, audit } from './db.mjs';

export const CURRENCIES = ['PLN', 'EUR', 'USD', 'GBP'];
const BRAND_PREFIX = 'reseller_brand:';

export function brandFor(reseller) {
  const key = String(reseller || '');
  let custom = null;
  try { custom = JSON.parse(setting(`${BRAND_PREFIX}${key}`, '') || 'null'); } catch { custom = null; }
  return {
    reseller: key,
    name: custom?.name || setting('brand_name', 'OpenAdmin'),
    logo: custom?.logo || '',
    support_email: custom?.support_email || '',
    footer: custom?.footer || '',
    payment_instructions: custom?.payment_instructions || '',
    accent: custom?.accent || '',
  };
}

export function validateBrand(input = {}) {
  const name = String(input.name || '').trim().slice(0, 60);
  if (name.length < 2) return { ok: false, error: 'Nazwa marki musi mieć co najmniej 2 znaki' };
  const logo = String(input.logo || '').trim().slice(0, 500);
  if (logo && !/^https?:\/\/|^\//.test(logo)) return { ok: false, error: 'Logo musi być adresem http(s) lub ścieżką /' };
  const support = String(input.support_email || '').trim().slice(0, 200);
  if (support && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(support)) return { ok: false, error: 'Nieprawidłowy e-mail wsparcia' };
  const accent = String(input.accent || '').trim().slice(0, 20);
  if (accent && !/^#[0-9a-f]{3,8}$/i.test(accent)) return { ok: false, error: 'Kolor musi być kodem HEX' };
  return {
    ok: true,
    value: {
      name,
      logo,
      support_email: support,
      footer: String(input.footer || '').trim().slice(0, 300),
      payment_instructions: String(input.payment_instructions || '').trim().slice(0, 500),
      accent,
    },
  };
}

export function saveBrand(reseller, input, actor = reseller) {
  const checked = validateBrand(input);
  if (!checked.ok) return checked;
  setSetting(`${BRAND_PREFIX}${reseller}`, JSON.stringify(checked.value));
  try { audit(actor, 'reseller', 'portal.brand', reseller, ''); } catch { /* audit best effort */ }
  return { ok: true, value: checked.value };
}

export function customerScope(reseller) {
  return all("SELECT id, username, email, package, suspended FROM users WHERE owner = ? AND level = 'user' ORDER BY username", String(reseller || ''));
}

export function ownedCustomer(reseller, userId) {
  return get("SELECT * FROM users WHERE id = ? AND owner = ? AND level = 'user'", Number(userId), String(reseller || ''));
}

export function invoicesForUser(userId) {
  return all('SELECT * FROM invoices WHERE user_id = ? ORDER BY issued_at DESC, id DESC', Number(userId));
}

export function invoicesForReseller(reseller) {
  return all(`SELECT i.*, u.username FROM invoices i JOIN users u ON u.id = i.user_id
    WHERE i.reseller = ? ORDER BY i.issued_at DESC, i.id DESC`, String(reseller || ''));
}

export function invoiceStatus(invoice, now = Date.now()) {
  if (invoice.status === 'paid') return 'paid';
  if (invoice.due_at && new Date(invoice.due_at).getTime() < now) return 'overdue';
  return 'unpaid';
}

export function money(cents, currency = 'PLN') {
  try { return new Intl.NumberFormat('pl-PL', { style: 'currency', currency }).format(Number(cents) / 100); }
  catch { return `${(Number(cents) / 100).toFixed(2)} ${currency}`; }
}

export function createInvoice({ reseller, userId, amountCents, currency = 'PLN', dueAt = null, note = '' }) {
  const customer = ownedCustomer(reseller, userId);
  if (!customer) return { ok: false, error: 'Klient nie należy do tego resellera' };
  const amount = Math.round(Number(amountCents));
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100000000) return { ok: false, error: 'Kwota musi być większa od zera' };
  const cur = String(currency || 'PLN').toUpperCase();
  if (!CURRENCIES.includes(cur)) return { ok: false, error: 'Nieobsługiwana waluta' };
  let due = null;
  if (dueAt) {
    const date = new Date(`${String(dueAt).slice(0, 10)}T12:00:00Z`);
    if (Number.isNaN(date.getTime())) return { ok: false, error: 'Nieprawidłowy termin płatności' };
    due = date.toISOString();
  }
  const number = `FV/${new Date().getUTCFullYear()}/${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const issued = nowIso();
  const result = run('INSERT INTO invoices(reseller,user_id,number,amount_cents,currency,status,issued_at,due_at,note) VALUES(?,?,?,?,?,?,?,?,?)',
    String(reseller), customer.id, number, amount, cur, 'unpaid', issued, due, String(note || '').slice(0, 500));
  try { audit(reseller, 'reseller', 'invoice.create', number, ''); } catch { /* audit best effort */ }
  return { ok: true, id: Number(result.lastInsertRowid), number };
}

export function setInvoicePayment(invoiceId, { provider = 'stripe', ref = '', url = '' } = {}) {
  const invoice = get('SELECT * FROM invoices WHERE id = ?', Number(invoiceId));
  if (!invoice) return { ok: false, error: 'Nie znaleziono faktury' };
  run('UPDATE invoices SET payment_provider = ?, payment_ref = ?, payment_url = ? WHERE id = ?', provider, ref, url, invoice.id);
  return { ok: true };
}

export function paymentInvoiceForUser(userId, invoiceId) {
  return get('SELECT * FROM invoices WHERE id = ? AND user_id = ?', Number(invoiceId), Number(userId));
}

export function markInvoicePaidByCustomer(userId, invoiceId, reference = '') {
  const invoice = paymentInvoiceForUser(userId, invoiceId);
  if (!invoice) return { ok: false, error: 'Nie znaleziono faktury' };
  if (invoice.status === 'paid') return { ok: true, already: true };
  run("UPDATE invoices SET status = 'paid', paid_at = ?, payment_ref = COALESCE(NULLIF(?, ''), payment_ref) WHERE id = ?", nowIso(), String(reference || ''), invoice.id);
  try { audit(invoice.reseller, 'reseller', 'invoice.paid.online', invoice.number, ''); } catch { /* best effort */ }
  return { ok: true };
}

export function unpaidStripeInvoices(reseller) {
  return all("SELECT * FROM invoices WHERE reseller = ? AND status != 'paid' AND payment_provider = 'stripe' AND payment_ref IS NOT NULL ORDER BY id", String(reseller || ''));
}

export function markInvoicePaid(reseller, invoiceId) {
  const invoice = get('SELECT * FROM invoices WHERE id = ? AND reseller = ?', Number(invoiceId), String(reseller || ''));
  if (!invoice) return { ok: false, error: 'Nie znaleziono faktury' };
  run("UPDATE invoices SET status = 'paid', paid_at = ? WHERE id = ?", nowIso(), invoice.id);
  try { audit(reseller, 'reseller', 'invoice.paid', invoice.number, ''); } catch { /* audit best effort */ }
  return { ok: true };
}
