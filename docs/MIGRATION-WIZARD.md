# Hosting migration checklist

`/user/migrate` guides one owned domain from a previous host through site files,
databases, mail, DNS and cutover.

## Evidence-based steps

| Step | Evidence |
|---|---|
| Strona i pliki | entries in the domain docroot |
| Bazy danych | databases owned by the account |
| Poczta | mailboxes for the domain |
| Strefa DNS | DNS records for the domain |
| Import backupu | completed `import_jobs` for the domain |
| Migracja IMAP | `imap_jobs` for the account/domain |
| Przełączenie DNS | explicit user confirmation |

Optional steps (backup import, IMAP) can be skipped; the checklist reports what
is actually present rather than assuming a migration succeeded.

## Plan

The source host, source IP and old nameservers are stored as notes in
`migration_plans` keyed by user and domain. They are not used to contact the old
server or to rewrite DNS automatically.

## Cutover

After testing the site and mail, change the registrar NS delegation and tick
**Potwierdzam przełączenie DNS**. This is a manual step by design; automatic
registrar failover is a separate DNS-cluster feature.

## Tools linked from each step

Files, databases, mailboxes, DNS, backups, IMAPSync and the domain page. The
checklist is per domain; repeat for each migrated domain.
