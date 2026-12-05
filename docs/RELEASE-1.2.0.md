# OpenAdmin 1.2.0 — release candidate checklist

The `self-improve` branch contains the feature set described in `CHANGELOG.md`.
Version is intentionally still `1.1.0` until the candidate passes the release
gate and the version bump is committed.

## Gate

1. `node tools/release-check.mjs` and `node --test --test-timeout=120000 tests/` — currently **449/449**.
2. `node tools/qa-final.mjs --widths 390,768,1024,1280,1440 --out /tmp/qa-1.2.0`
   — 502 routes, 0 issues, 14/14 security checks, 29 axe pages, 110 screenshots and 55 checks (public status markup included).
3. Backup a live 1.1.0 data directory and restore it into a staging 1.2.0
   instance; verify login, domains, mailboxes, DNS and backups.
4. Run one real update dry-run and one restore exercise on Debian.
5. Review new settings: OIDC secret, registrar credentials, backup passphrases,
   TSIG secrets and DNS failover webhook secret.
6. Only then bump `VERSION`, `package.json`, `site/build.py` and
   `build-info.json`, tag `v1.2.0` and publish the archive.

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
