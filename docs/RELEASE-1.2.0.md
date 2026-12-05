# OpenAdmin 1.2.0 — release checklist

Released as tag `v1.2.0` on 2026-12-05. The `self-improve` feature set is
summarised in `CHANGELOG.md`.

## Gate

1. `node tools/release-check.mjs` and `node --test --test-timeout=120000 tests/` — **449/449**.
2. `node tools/qa-final.mjs --widths 390,768,1024,1280,1440 --out /tmp/qa-1.2.0`
   — 502 routes, 0 issues, 14/14 security checks, 29 axe pages, 110 screenshots and 55 checks (public status markup included).
3. Backup a live 1.1.0 data directory and restore it into a staging 1.2.0
   instance; verify login, domains, mailboxes, DNS and backups.
4. Run one real update dry-run and one restore exercise on Debian.
5. Review new settings: OIDC secret, registrar credentials, backup passphrases,
   TSIG secrets and DNS failover webhook secret.
6. Version bump, source archive and tag `v1.2.0` are published with this
   checklist; `build-info.json` is generated at package time.

## Data compatibility

Additive SQLite columns/tables only. New tables are created lazily or in
`db.mjs`; no destructive migration is required. Existing backups remain
restorable; encrypted uploads are only produced when the user enables them.

## Rollback

The update center keeps its signed-manifest rollback path. The health watchdog
retains the previous tree for one hour after a healthy commit. Database backups
are created before the panel update job swaps files.

## Known limitations

- DNS cluster automatic failover performs transfer readiness and registrar
  updates only when registrar credentials and `auto_failover` are configured.
- Encrypted backup uploads are not automatically decrypted from remote storage
  on restore; use the local archive or decrypt the downloaded file.
- OIDC requires an HTTPS issuer, an exact redirect URI and `email_verified: true`.

## Release evidence

- Unit/integration suite: 449/449.
- QA: 502 routes, 0 issues, 14/14 security checks, 29 axe pages, 110 screenshots, 55 checks.
- Production smoke: `https://192.168.3.240:2222/healthz` returns 200, login/status/API pages 200,
  existing 2 users and 3 domains intact.
- The pre-tag SQLite migration was exercised against a snapshot of the live database;
  the first deploy attempt rolled back cleanly before the migration fix.
