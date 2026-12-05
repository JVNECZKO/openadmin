# Disaster-recovery exercise register

Backup Center → **Gotowość** includes **Rejestr ćwiczeń DR**.

## What is recorded

Every successful or failed **Test przywracania** writes a row to
`dr_exercises`: backup run id, filename, ok/verified flags, entry count, error,
admin actor and timestamp. The last 10 exercises are shown in the readiness
tab.

## Reminder

The daily `dr.reminder` job checks the latest exercise. If there is none or it
is older than 90 days, it creates a `warn` notification for the admin with the
readiness link. Repeats are deduplicated for 24 hours.

## Export

The readiness card links to `/admin/backup-center/dr.csv` (latest 100 exercises)
for an audit package. The export is `text/csv` and never cached; cells starting with `=`, `+`, `-` or
`@` are prefixed with an apostrophe to prevent spreadsheet formula injection.

## Why it matters

A backup is not proven until a restore is tested. The register gives an
auditable trail of when the test ran, which archive was used, and whether the
SHA-256 integrity check passed.

## Limits

- The register records the panel's non-destructive preview test; it is not a
  full production failover.
- The register keeps the latest 500 rows; older exercises are pruned on insert.
- The reminder only notifies; it does not start a restore test by itself.
