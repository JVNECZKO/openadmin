# cPanel / DirectAdmin migration

Admin → **Migracja backupów** (`/admin/import`) imports a `.tar.gz` account backup
into an existing panel user.

## Supported

| Source | What is imported |
|---|---|
| cPanel `cpmove-*.tar.gz` | `homedir/public_html` → the domain document root; `dnszones/*.db` → panel DNS records; `mysql/*.sql` → a MariaDB database `${user}_${name}` |
| DirectAdmin backup | `backup/domains/<domain>/public_html` → document root; DNS and SQL as above |
| Generic tar.gz | zones/SQL are detected; website files land in the account |

A report lists domains, DNS records, file count, databases and everything skipped.

## Not imported

- mailbox passwords (create mailboxes again; passwords cannot be exported),
- cron jobs, PHP versions, SSL private keys, FTP passwords,
- cPanel addon/subdomain mapping is best-effort based on directory names.

## Server-to-server sources

The form accepts three source types:

1. a browser upload (7 MB),
2. an absolute path on the panel server,
3. an HTTP(S) backup URL (up to 512 MB) with an optional Bearer token.

URL downloads use the outbound SSRF policy: only public HTTP(S) origins are
accepted, redirects are limited, and the response is size-capped. Private host
addresses must be copied to the panel first.

## Snapshot and rollback

Before an import starts, the panel creates:

- a `tar.gz` snapshot of the target account home in
  `/var/lib/openadmin/migrations/`,
- a JSON snapshot of the target account's domains and DNS records.

A completed import appears in **Historia migracji i rollback**. **Wycofaj**
restores the home snapshot, restores the saved DNS records, drops databases
created by the import and removes domains created by it. Files added to an
existing document root after the snapshot are not deleted by the restore. Keep
the migration snapshots until the new server has been verified.

## Limits and safety

- Browser upload: 7 MB (base64). Remote URL: up to 512 MB. For larger files copy
  the archive to `/var/lib/openadmin/imports/` over SFTP and provide the absolute path.
- Archives with absolute paths or `..` are refused.
- Extraction happens in a private temporary directory and is removed afterwards.
- Existing domains are not overwritten; imported DNS records replace records with the
  same name in that zone.
- Run a backup and check the report before switching DNS to the new server.
