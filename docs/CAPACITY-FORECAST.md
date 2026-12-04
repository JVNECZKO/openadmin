# Capacity forecast and weekly digest

The panel turns `usage_daily` samples into an early warning before a package
limit is exhausted.

## Rules

- Disk forecast: average daily growth from the last 7 deltas, projected 30 days.
- Bandwidth forecast: average daily transfer from the last 7 samples, projected
  over the next 30 days; the quota is the package's monthly transfer limit.
- A quota with limit `0` is unlimited and never raises a risk.
- Risk levels: `watch` at 70%, `high` at 85%, `critical` at 100% or when the
  projection reaches 100%.
- `daysLeft` is `null` when there is no positive trend or no limit.

## Where to see it

- Customer **Statistics** shows the disk/transfer forecast and days to the limit.
- Administrator **Prognoza limitów** (`/admin/usage-forecast`) shows every
  customer, the generated weekly digest and a button that stores the digest in
  the admin notification feed.

The digest is intentionally manual in this release: no automatic scheduler job
is added, so the administrator decides when to send it. The text is also
available on the page for copying into an e-mail.

## Tests

- `tests/usage-forecast.test.mjs` covers additive/rate projections, unlimited
  quotas and digest text.
- `tests/smoke.test.mjs` covers the admin page and notification write.
