# WordPress staging, snapshots and update rollback

The WordPress manager (`/user/wordpress`) now offers three operations per site.

## Staging clone

- Copies the site into a random, unguessable directory under the domain
  document root (`staging-<timestamp>-<secret>`).
- Copies the database into a new database and rewrites `DB_NAME`, `DB_USER`,
  `DB_PASSWORD`, `WP_HOME` and `WP_SITEURL` in the cloned `wp-config.php`.
- Reports the staging URL and any database warning. The staging site runs on
  the same server with a separate database; it is not a separate vhost.
- Because it is reachable from the web, protect sensitive staging sites with
  HTTP authentication or keep them offline when not in use.

## Snapshot

Creates a tar.gz of the site root and, when MariaDB is available, a SQL dump in
`/var/lib/openadmin/wp-snapshots/`. Snapshots stay until manually removed.

## Update with rollback

1. Creates a snapshot first.
2. Runs `wp core update` and `wp plugin update --all` through WP-CLI.
3. On a non-zero exit, restores the file snapshot and imports the database dump,
   then reports `rolledBack`.
4. The snapshot remains available after a successful update.

WP-CLI and PHP CLI are required; if either is missing, the operation stops
before changing anything. The operation is user-initiated; no automatic
WordPress update schedule is enabled.

## Limits

- Staging does not rewrite serialized URLs already stored in the database; use
  WP-CLI search-replace for content with embedded absolute URLs.
- The staging clone is not a separate vhost and has no automatic HTTPS
  certificate.
- Snapshots are local to the panel server; the 3-2-1 backup policy is separate.
