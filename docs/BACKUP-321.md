# Backup 3-2-1 readiness

**Centrum backupów → Gotowość 3-2-1** evaluates whether the configured backup
jobs actually provide a recoverable copy set.

## Requirements

1. **3 copies** — the local archive plus at least two enabled remote
   destinations with recent successful runs.
2. **2 media** — for example local disk + SFTP, or local disk + S3.
3. **1 offsite** — an enabled SFTP/S3 destination whose host is not localhost,
   loopback, link-local or RFC1918.
4. **Fresh backup** — the latest successful run is no older than 48 hours.
5. **Restore test** — a verified SHA-256/integrity dry-run must exist for that
   exact latest run.

Copy and media numbers are unique destinations, not repeated jobs to the same
server. A local-only job is valid but cannot satisfy 3-2-1.

## Restore test

**Testuj przywracanie** calls the existing non-destructive dry-run:
`previewRestoreRun`. It inspects the archive, SHA-256, entries and conflicts but
does not extract into live homes or alter the database. The result is stored in
the `backup_restore_test` setting and shown on the readiness tab.

A test is tied to a specific run id; a newer backup requires a new test.

## Limits

- The policy evaluates metadata and archive integrity; it does not replace an
  actual periodic restore drill on a separate host.
- SFTP uses `curl`; plain FTP is not considered a safe offsite.
- The readiness page is advisory; it does not block backup jobs or restore.
