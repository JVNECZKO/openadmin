import test from 'node:test';
import assert from 'node:assert/strict';
import { createStripeCheckout, retrieveStripeSession, reconcileStripeSession } from '../src/payments.mjs';

const invoice = { id: 7, number: 'FV/2026/TEST', amount_cents: 4900, currency: 'PLN' };
const secret = ['sk', 'test', '1234567890123456'].join('_');

test('Stripe checkout sends exact invoice amount and metadata', async () => {
  let request;
  const result = await createStripeCheckout({
    secret, invoice, customerEmail: 'client@example.test',
    successUrl: 'https://panel.test/portal/payments/return?session_id={CHECKOUT_SESSION_ID}',
    cancelUrl: 'https://panel.test/portal',
    fetchImpl: async (url, init) => {
      request = { url, init };
      return { ok: true, json: async () => ({ id: 'cs_test_12345678', url: 'https://checkout.stripe.com/c/pay/test', amount_total: 4900, currency: 'pln' }) };
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.url, 'https://checkout.stripe.com/c/pay/test');
  assert.match(request.url, /api\.stripe\.com\/v1\/checkout\/sessions/);
  assert.equal(request.init.headers.Authorization, `Bearer ${secret}`);
  const body = new URLSearchParams(request.init.body);
  assert.equal(body.get('line_items[0][price_data][unit_amount]'), '4900');
  assert.equal(body.get('metadata[invoice_id]'), '7');
  assert.equal(body.get('client_reference_id'), '7');
  assert.equal(body.get('customer_email'), 'client@example.test');
});

test('Stripe session reconciliation checks invoice, amount and currency', () => {
  const session = { id: 'cs_test_12345678', payment_status: 'paid', amount_total: 4900, currency: 'pln', metadata: { invoice_id: '7' } };
  assert.equal(reconcileStripeSession(invoice, session).ok, true);
  assert.equal(reconcileStripeSession(invoice, { ...session, payment_status: 'unpaid' }).ok, false);
  assert.equal(reconcileStripeSession(invoice, { ...session, metadata: { invoice_id: '8' } }).ok, false);
  assert.equal(reconcileStripeSession(invoice, { ...session, amount_total: 1 }).ok, false);
  assert.equal(reconcileStripeSession(invoice, { ...session, currency: 'eur' }).ok, false);
});

test('Stripe retrieval rejects malformed session ids', async () => {
  const bad = await retrieveStripeSession({ secret, sessionId: '../etc', fetchImpl: async () => { throw new Error('must not fetch'); } });
  assert.equal(bad.ok, false);
});
