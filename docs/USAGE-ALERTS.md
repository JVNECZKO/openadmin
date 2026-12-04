# Usage threshold alerts

The `usage.alerts` job runs every five minutes and checks each user/reseller
against package limits.

## Metrics

- **Disk** — max of domain `disk_mb` sum and 30-day `usage_daily` disk.
- **Bandwidth** — 30-day `usage_daily` bandwidth sum.
- **Mailbox** — sum of mailbox `used_mb` divided by sum of `quota_mb`.

Unlimited metrics (limit 0) are skipped.

## Thresholds

Admin → **Alerty progowe** (`/admin/usage-alerts`) sets disk, bandwidth and
mailbox percentages (50–100; defaults 85/90/85). The job adds an in-app
notification (and push for the `quota` event) at `warn` or `danger` (≥95%).

Alerts use `dedupeKey = usage.alert.<user>.<metric>` with a 24-hour window, so a
persistently full disk does not create one notification per scheduler tick.

## Manual check

**Sprawdź teraz** runs the same evaluation and reports how many accounts were
checked and how many new alerts were emitted.

## Limits

- Thresholds are global; per-account thresholds are not implemented.
- Usage numbers come from the panel's `usage_daily`/domain/mailbox tables, not
  from a live `du` on every request.
- Alerts do not automatically upgrade packages or delete data.
