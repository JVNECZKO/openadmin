# Public status page

`/status` is a public, unauthenticated availability page for customers;
`/status.json` is the machine-readable equivalent; `/status.rss` publishes the
incident feed for RSS readers. Neither exposes customer
names, domains, logs or internal addresses.

## What is checked

- **Panel i API** — the panel process is serving this page.
- **Serwer WWW** — TCP 80 or 443.
- **DNS** — TCP 53.
- **Poczta** — TCP 25 or 993.
- **Bazy danych** — TCP 3306.

On a fresh installation the panel service reports `ok` (the page is answering)
while system services stay `unknown` until the first check. In sandbox mode only
the panel is known. On Linux the scheduler job `status.check` runs every five
minutes and records one row per service in `status_checks`.

## Maintenance window

When maintenance mode is active, `/status` shows the configured message and
until time; a future `from` shows a planned-window banner without blocking., and `/status.json` adds a `maintenance` object. Customer sites keep
serving; only the panel is blocked.

## History

The page shows the latest observation, average latency and 30-day uptime
(percentage of known `ok` samples). Unknown observations are excluded from the
percentage. Samples older than 120 days are pruned.

## Incidents

Admin → **Status publiczny** can publish an incident with title, description and
severity (minor/major/critical). Active incidents appear on `/status` and in
`/status.json`; resolving removes them from the active list but keeps history in
the admin table. Admins can append updates (`monitoring`, `identified`,
`resolved`); the newest update is shown publicly. An update with status
`resolved` also closes the incident. Incidents never include customer data.

## Retention

Incidents keep the latest 500 resolved rows; active incidents are never pruned.
Each incident keeps its latest 50 updates; older rows are pruned on write. `status_checks` samples older than 120 days are pruned by the
check job.

## Operations

Admin → **Status publiczny** (`/admin/status`) shows the table and a **Sprawdź
teraz** button. The service summary is cached for five seconds in-process (invalidated after a
check); public endpoints cache for 60 seconds and the HTML refreshes
every two minutes.

## Limits

- TCP checks confirm a listener, not application correctness.
- No external probing or third-party monitoring service is used.
- The status page itself is only as available as the panel; use an external
  monitor for the panel URL if needed.
