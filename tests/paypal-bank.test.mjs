import test from 'node:test';
import assert from 'node:assert/strict';
import { createPayPalOrder, capturePayPalOrder, reconcilePayPalCapture } from '../src/payments.mjs';
import { parseBankCsv, reconcileBankRows } from '../src/bankreconcile.mjs';

const invoice = { id: 42, number: 'FV/2026/ABCD', amount_cents: 4900, currency: 'PLN' };
const order = { id: 'ORDER123456', links: [{ rel: 'approve', href: 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER123456' }] };

function paypalFetch(calls = []) {
  return async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/v1/oauth2/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'access-token' }) };
    if (url.endsWith('/v2/checkout/orders')) return { ok: true, status: 201, json: async () => order };
    if (url.includes('/capture')) return { ok: true, status: 201, json: async () => ({ status: 'COMPLETED', purchase_units: [{ payments: { captures: [{ id: 'CAP1', status: 'COMPLETED', custom_id: '42', amount: { value: '49.00', currency_code: 'PLN' } }] } }] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test('PayPal order creation uses invoice amount and returns approval URL', async () => {
  const calls = [];
  const result = await createPayPalOrder({
    clientId: 'Aa1234567890123456', secret: 'secret', mode: 'sandbox', invoice,
    returnUrl: 'https://panel.test/portal/payments/paypal/return', cancelUrl: 'https://panel.test/portal', fetchImpl: paypalFetch(calls),
  });
  assert.equal(result.ok, true);
  assert.equal(result.id, 'ORDER123456');
  assert.match(result.url, /paypal/);
  const body = JSON.parse(calls[1].init.body);
  assert.equal(body.purchase_units[0].amount.value, '49.00');
  assert.equal(body.purchase_units[0].custom_id, '42');
});

test('PayPal capture is accepted only for the exact invoice', async () => {
  const calls = [];
  const captured = await capturePayPalOrder({ clientId: 'Aa1234567890123456', secret: 'secret', orderId: 'ORDER123456', fetchImpl: paypalFetch(calls) });
  assert.equal(captured.ok, true);
  const result = reconcilePayPalCapture(invoice, captured.capture);
  assert.equal(result.ok, true);
  assert.equal(reconcilePayPalCapture(invoice, { ...captured.capture, amount: { value: '1.00', currency_code: 'PLN' } }).ok, false);
  assert.equal(reconcilePayPalCapture(invoice, { ...captured.capture, custom_id: '41' }).ok, false);
});

test('bank CSV reconciliation matches invoice number and amount', () => {
  const parsed = parseBankCsv('amount;currency;reference\n49,00;PLN;FV/2026/ABCD\n10,00;PLN;unknown');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rows[0].amount, 4900);
  const result = reconcileBankRows(parsed.rows, [invoice]);
  assert.equal(result.matched.length, 1);
  assert.equal(result.matched[0].invoice.id, 42);
  assert.equal(result.unmatched.length, 1);
});
