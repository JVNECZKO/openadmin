# Reseller customer portal and invoices

OpenAdmin 1.1.x includes a lightweight white-label portal for reseller
customers at `/portal`.

## Configure the brand

1. Sign in as a reseller.
2. Open **Portal i faktury** (`/reseller/billing`).
3. Set the brand name, logo URL/path, support e-mail, payment instructions and
   footer. The accent colour is validated as HEX and stored for future themes.
4. Use **Podgląd portalu** to open the customer view.

Branding is stored per reseller under the `reseller_brand:<username>` setting.
An unconfigured reseller falls back to the global panel brand.

## Online payments

The reseller can choose **Stripe Checkout** in the payment settings. The secret
key is encrypted with the panel key, never returned to the browser, and is
validated as `sk_test_…` or `sk_live_…`. An unpaid invoice in the customer
portal then gets a **Zapłać online** button.

- The panel creates a Stripe Checkout Session server-side; the browser is
  redirected to Stripe's hosted checkout.
- On return, the panel retrieves the Session and accepts it only when Stripe
  reports `payment_status=paid`, the invoice metadata matches, and the amount
  and currency equal the invoice.
- **Synchronizuj płatności** on the reseller billing page reconciles all unpaid
  Stripe invoices and records confirmed payments.
- Manual transfer is still supported; the reseller can mark an invoice paid.
- **PayPal Orders v2** is available: the panel creates an order with the exact
  invoice amount and `custom_id`, redirects to approval, captures on return and
  verifies the capture amount/currency/invoice before marking paid.
- **Bank CSV reconciliation**: paste a statement with columns `amount`/`kwota`,
  `currency`/`waluta`, `reference`/`tytuł`; the panel matches the invoice number,
  amount and currency on unpaid invoices. Unmatched rows are reported and no
  invoices are created or deleted.
- Manual transfer remains the fallback.

## Invoices

- The reseller selects one of their own customers, an amount, currency and due
  date. The server rejects foreign customer IDs.
- Invoice numbers are generated as `FV/<year>/<random>` and shown in the
  customer portal with `do zapłaty`, `opłacona` or `zaległa` status.
- There is no payment gateway in this release. The reseller marks an invoice as
  paid from the billing table after receiving a transfer.
- Payment instructions configured in the brand are shown under the invoice list.

## White-label technical panel

Customers and team members of a reseller see the reseller's name, logo and footer
in the technical panel (`/user` and reseller team views), not only in `/portal`.
The override is resolved from `reseller_brand:<owner>`; a customer with no
reseller keeps the global panel branding.

The reseller can share `/login?reseller=<username>`; the login page then uses the
brand name, logo and footer and preserves the reseller parameter through a failed
login. The branding card links to this preview. Without the parameter the login
stays on the global brand because no owner is known yet.

## Customer portal

The portal shows:

- active domains with SSL and disk usage,
- invoices and payment instructions,
- the customer's tickets and a form that creates a real ticket and first
  message.

Customers can still open the technical panel from the portal header. Portal
routes require a normal panel session and CSRF; ticket and invoice operations
are scoped to the authenticated user and their owning reseller.
