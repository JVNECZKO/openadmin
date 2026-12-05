<div align="center">

<img src="src/public/favicon.svg" width="76" alt="OpenAdmin logo">

<h1>OpenAdmin</h1>

<p><strong>The hosting panel you can actually own.</strong></p>

<p>A free, open-source, DirectAdmin-compatible control panel for real servers.<br>
Domains, DNS, mail, files, databases, SSL, backups and a 110-command API — with no licence keys and no npm dependencies.</p>

<p>
  <a href="https://openadmin.live"><img alt="Live site" src="https://img.shields.io/badge/live-openadmin.live-0a6daa?style=for-the-badge"></a>
  <a href="LICENSE"><img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-0a6daa?style=for-the-badge"></a>
  <img alt="Node.js 22.5+" src="https://img.shields.io/badge/node-%E2%89%A522.5-15803d?style=for-the-badge">
  <img alt="Zero npm dependencies" src="https://img.shields.io/badge/dependencies-0-15803d?style=for-the-badge">
  <img alt="Free forever" src="https://img.shields.io/badge/price-%E2%82%AC0-15803d?style=for-the-badge">
  <a href="https://github.com/JVNECZKO/openadmin/actions/workflows/tests.yml"><img alt="Tests" src="https://github.com/JVNECZKO/openadmin/actions/workflows/tests.yml/badge.svg?branch=main"></a>
</p>

<p>
  <a href="https://openadmin.live"><strong>Website</strong></a> ·
  <a href="https://openadmin.live/pl/"><strong>Polski</strong></a> ·
  <a href="https://github.com/JVNECZKO/openadmin/releases/download/v1.1.0/openadmin-1.1.0.tar.gz"><strong>Download v1.1.0</strong></a> ·
  <a href="https://github.com/JVNECZKO/openadmin"><strong>GitHub</strong></a> ·
  <a href="docs/API.md"><strong>API</strong></a> ·
  <a href="docs/LINUX-DEPLOY.md"><strong>Deploy</strong></a>
</p>

</div>

<p align="center">
  <a href="https://openadmin.live"><img src="docs/readme/hero.jpg" alt="The OpenAdmin landing page"></a>
</p>

## Why OpenAdmin

OpenAdmin is a clean-room reimplementation of the DirectAdmin panel experience: the same three
permission levels, the same information architecture and the same <code>CMD_API_*</code> command
surface — rebuilt as readable JavaScript and released under the AGPL-3.0.

It is not a mockup. Every screen writes real system artefacts: BIND zones, Maildirs, web-server
vhosts, crontabs, tar.gz backups, MariaDB databases and TLS certificates.

- **Three panels, one login.** Admin ⊃ Reseller ⊃ User, with package limits enforced in the UI and the API.
- **Passkeys and break-glass recovery.** WebAuthn second factor plus a one-time emergency link, alongside TOTP and recovery codes.
- **Four web servers.** Nginx, Apache, OpenLiteSpeed and LiteSpeed Enterprise: detect, generate, validate, deploy.
- **DirectAdmin-compatible.** All 110 published <code>CMD_API_*</code> commands, plus a JSON REST API and OpenAPI 3.
- **Real mail.** Mailboxes, quotas, forwarders, autoresponders, catch-all, webmail, IMAP and MTA delivery.
- **Own everything.** SQLite plus ordinary files. Backups are archives you can open; zones are BIND files.
- **Free forever.** AGPL-3.0, no licence server, no account limits, no telemetry.

## Screenshots

| | |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) | ![Email accounts](docs/screenshots/email.png) |
| User dashboard with live usage, domains and limits | Mailboxes, quotas and the built-in webmail |
| ![Admin dashboard](docs/screenshots/admin.png) | ![Web server](docs/screenshots/webserver.png) |
| Server overview, services, bandwidth and tickets | Four stacks, generated vhosts and validation |
| ![MariaDB](docs/screenshots/mariadb.png) | ![File manager](docs/screenshots/files.png) |
| Live MariaDB, databases and the SQL console | Jailed file manager with upload and inline editing |
| ![Webmail](docs/screenshots/webmail.png) | ![Web apps](docs/screenshots/webapps.png) |
| Webmail that works without external services | phpMyAdmin and Roundcube provisioning |

<p align="center">
  <img src="docs/readme/mobile.jpg" width="280" alt="OpenAdmin on a phone">
</p>

## Quick start

Requires **Node.js 22.5+**. Nothing else — not even <code>npm install</code>.

### Run the demo

    curl -fsSLO 'https://github.com/JVNECZKO/openadmin/releases/download/v1.1.0/openadmin-1.1.0.tar.gz'
    tar xzf openadmin-1.1.0.tar.gz
    cd openadmin-1.1.0
    OA_DEMO=1 node src/server.mjs

Open <http://127.0.0.1:2222> and sign in:

| Level | Username | Password |
|---|---|---|
| User | <code>demouser</code> | <code>demo</code> |
| Reseller | <code>demoreseller</code> | <code>demo</code> |
| Admin | <code>demoadmin</code> | <code>demo</code> |

The demo runs in the sandbox provider: real files under the data directory, simulated service control.
No root, no database server, no signup.

### Production install

On a fresh Debian 12, Ubuntu 22.04+, Rocky 9 or AlmaLinux 9 server:

    sudo ./install.sh --port 2222

The installer creates the <code>openadmin</code> system user and <code>/var/lib/openadmin</code>, installs
Node.js if needed, writes a hardened systemd unit and prints a generated admin password once. Open port
2222 in your firewall.

Full details: [docs/LINUX-DEPLOY.md](docs/LINUX-DEPLOY.md).

### Docker Compose

    cp .env.example .env   # set OA_ADMIN_PASSWORD
    docker compose up -d --build

Open <http://127.0.0.1:2222>. The container runs as non-root, keeps its data in
the `openadmin-data` volume and is limited to the sandbox provider. Details and
caveats: [docs/CONTAINER.md](docs/CONTAINER.md).

### From a clone

    git clone https://github.com/JVNECZKO/openadmin.git
    cd openadmin
    OA_DEMO=1 node src/server.mjs

### CLI

    node bin/openadmin.mjs install --demo
    node bin/openadmin.mjs doctor
    node bin/openadmin.mjs start
    node bin/openadmin.mjs passwd admin --random

## Usage

The panel is a single Node process. After starting it, open the printed URL and
sign in with the credentials created by the installer or demo seed.

```bash
# Local demo (simulated OS, real files and SQLite)
OA_DEMO=1 OA_PORT=2222 node src/server.mjs

# Production-style process
OA_PROVIDER=linux OA_PORT=2222 OA_DATA_DIR=/var/lib/openadmin \
  node src/server.mjs
```

Useful entry points:

| What | Where |
|---|---|
| User dashboard, mail, files, domains | `/user` |
| White-label customer portal | `/portal` |
| Reseller customers, team and invoices | `/reseller`, `/reseller/team`, `/reseller/billing` |
| Admin health, audit export and update center | `/admin/health`, `/admin/audit-export`, `/admin/updates-center` |
| DirectAdmin-compatible API | `/CMD_API_DOMAIN` |
| REST API and OpenAPI | `/api/v1/me`, `/api/v1/openapi.json` |
| PWA manifest / offline shell | `/manifest.webmanifest`, `/offline` |

A concrete REST example:

```bash
curl -u demouser:demo http://127.0.0.1:2222/api/v1/domains
curl -u demoadmin:demo -X POST http://127.0.0.1:2222/api/v1/users \
  -H 'Content-Type: application/json' \
  -d '{"username":"teamuser","email":"team@example.com","package":"default"}'
```

The CLI exposes the same operational entry points:

```bash
node bin/openadmin.mjs doctor
node bin/openadmin.mjs passwd admin --random
node bin/openadmin.mjs useradd customer --package default
```

## Configuration

All settings are environment variables with safe defaults. The panel writes its
own `secret.key` into `OA_DATA_DIR` (mode 0600); do not put that secret in
environment variables or commit it.

| Variable | Default | Purpose |
|---|---|---|
| `OA_PORT` | `2222` | HTTP(S) listener port |
| `OA_HOST` | `127.0.0.1` | Bind address; use `0.0.0.0` behind a trusted firewall/reverse proxy |
| `OA_DATA_DIR` | `./data` | SQLite, sessions, backups and generated secrets |
| `OA_PROVIDER` | `sandbox` | `sandbox` simulator or `linux` system provider |
| `OA_DEMO` | `0` | Seed demo users and enable demo conveniences |
| `OA_HTTPS` | `0` | Serve TLS directly; pair with `OA_CERT`/`OA_KEY` |
| `OA_CERT`, `OA_KEY` | empty | PEM certificate and key paths |
| `OA_SESSION_TTL` | `12` | Session lifetime in hours |
| `OA_SERVER_NAME`, `OA_SERVER_IP` | hostname / `127.0.0.1` | Display name and default DNS address |
| `OA_NS1`, `OA_NS2` | `ns1.<hostname>`, `ns2.<hostname>` | Default nameservers |
| `OA_MYSQL_ADMIN_USER`, `OA_MYSQL_ADMIN_PASSWORD` | `root`, empty | MariaDB admin connection; never passed in argv |
| `OA_MYSQL_SOCKET` or `OA_MYSQL_HOST`/`OA_MYSQL_PORT` | empty / `3306` | MariaDB transport |
| `OA_MAX_UPLOAD_MB` | `64` | Shared upload ceiling |

A systemd deployment normally uses an `EnvironmentFile`:

```ini
# /etc/openadmin/openadmin.env (mode 0600)
OA_PROVIDER=linux
OA_PORT=2222
OA_HOST=127.0.0.1
OA_DATA_DIR=/var/lib/openadmin
OA_SERVER_NAME=panel.example.com
OA_SERVER_IP=203.0.113.10

# unit
EnvironmentFile=/etc/openadmin/openadmin.env
ExecStart=/usr/bin/node /usr/local/openadmin/src/server.mjs
```

Branding, update channel and mail/backup destinations are configured in the
panel after first login; they are not hardcoded in the environment.

## Limitations

OpenAdmin reports what it cannot do instead of faking it:

- **DNS clustering** provides secondary transfer policy, rsync/SSH zone sync
  and SOA/failover readiness alerts. Automatic registrar delegation changes are
  deliberately not performed (see `docs/DNS-CLUSTER.md`).
- **Online payments:** Stripe Checkout is implemented; PayPal and bank-feed
  reconciliation are not (see `docs/RESELLER-PORTAL.md`).
- **WordPress staging** is a same-server clone with a separate database and an
  unguessable path; it is not a separate vhost. `wp-cli` is required for
  updates, and serialized URLs in existing content are not rewritten.
- **Site audit** is static HTML/transport analysis, not Lighthouse and not real
  Core Web Vitals (see `docs/SITE-AUDIT.md`).
- **DR exercise register** — auditable restore tests and 90-day reminders.
- **Mail deliverability history** — stored SPF/DKIM/DMARC snapshots and trend.
- **Update health watchdog** — one-hour rollback window after a panel update.
- **Maintenance mode** — scheduled 503 window with admin bypass and public health/status.
- **Domain transfer readiness** — RDAP status, lock detection and a safe checklist.
- **Visual regression** — local PNG diff for QA screenshots, optional baseline.
- **Usage threshold alerts** — disk/bandwidth/mailbox alerts with 24-hour dedupe.
- **SSO/OIDC** — authorization code + PKCE, JWKS signature checks and local 2FA.
- **DMARC aggregate reports** — local XML parsing, weighted pass/fail and top
  failing sources.
- **Customer timeline** — reseller-scoped audit view for one account, its domains
  and actions taken by the customer.
- **Encrypted backup uploads** — AES-256-GCM copy for remote destinations;
  local archives stay restorable.
- **Public status page** (`/status`, `/status.json`) reports panel/web/DNS/mail/database
  availability and 30-day uptime without customer data.
- **Log Center** is a bounded tail viewer (2,000 lines); backup tables show
  bounded recent runs rather than an unbounded historical pager.
- **PWA** installs, serves an offline shell and supports Web Push/VAPID
  notifications for critical events; push requires HTTPS and user permission.
- **Sandbox provider** simulates service control; files and SQLite are real, but
  systemd/BIND/Exim actions require `OA_PROVIDER=linux` and root.
- The API and UI deliberately do not include a billing/accounting suite,
  domain-registrar renewal automation or a payment gateway beyond Stripe.

Known unsupported areas are tracked in [docs/PLATFORM-FEATURES.md](docs/PLATFORM-FEATURES.md)
and [docs/CRUD-AUDIT.md](docs/CRUD-AUDIT.md).

## What is inside

| Area | Included |
|---|---|
| Domains | Add-on domains, subdomains, pointers, redirects, per-domain PHP and SSL |
| DNS | BIND zone editor, validation, deployment, DKIM records |
| Email | Mailboxes, quotas, forwarders, autoresponders, vacation, catch-all, spam filters |
| Webmail | Folders, compose, reply, drafts, attachments, local delivery and MTA queue |
| Files | Jailed file manager, uploads, inline editor, tar.gz download |
| Databases | Live MariaDB databases, users, grants and SQL console; phpMyAdmin |
| Web servers | Nginx, Apache, OpenLiteSpeed, LiteSpeed Enterprise |
| Security | scrypt passwords, TOTP 2FA, CSRF tokens, throttling, audit log |
| Operations | Backups, restore, cron, process monitor, log viewer, health checks |
| Apps | WordPress, Nextcloud, phpMyAdmin, Roundcube, Node.js and Python apps |
| API | 110 <code>CMD_API_*</code> commands, REST <code>/api/v1</code>, OpenAPI 3 |
| Migration | cPanel and DirectAdmin backup import |

## Architecture

    src/
      server.mjs            HTTP server, routing, sessions, CSRF, static assets
      router.mjs            tiny :param router
      config.mjs            env-driven configuration
      db.mjs                node:sqlite schema, migrations, seeding, password hashing
      auth.mjs              login, sessions, capabilities, rate limits, API auth
      core/access.mjs       visibility rules, quotas, counters, usage series
      providers/index.mjs   system boundary: sandbox simulator and Linux/systemd provider
      webserver.mjs         Nginx/Apache/OpenLiteSpeed/LiteSpeed vhost generation
      mariadb.mjs           live MariaDB client
      apps.mjs              phpMyAdmin and Roundcube provisioning
      backups.mjs           tar.gz backups, validation and restore
      dns.mjs               BIND zone rendering, validation and deployment
      cron.mjs              crontab rendering and installation
      mail.mjs              Maildirs, Dovecot passwd-file, Exim maps, deployment
      ssl.mjs               OpenSSL/certbot certificates, PEM validation
      usage.mjs             disk and access-log metering
      ui/                   server-rendered components and pages
      public/               app.css, app.js, favicon.svg, i18n.js

The panel is one Node process, one SQLite file and no build step. Everything privileged goes through
<code>src/providers/index.mjs</code>, so the same product can run against the sandbox provider on a laptop
and the Linux provider on a real server.

## API

### DirectAdmin-compatible

HTTP Basic authentication, URL-encoded responses, <code>error=0</code> convention:

    curl -u demouser:demo http://127.0.0.1:2222/CMD_API_DOMAIN
    # error=0&text=Domains&list%5B%5D=example.com&list%5B%5D=demo-site.org

    curl -u demouser:demo "http://127.0.0.1:2222/CMD_API_POP?action=create&domain=example.com&user=hello&passwd=secret123"
    # error=0&text=Email%20account%20hello%40example.com%20created

### REST

    curl -u demouser:demo http://127.0.0.1:2222/api/v1/me
    curl -u demouser:demo http://127.0.0.1:2222/api/v1/domains
    curl -u demoadmin:demo -X POST http://127.0.0.1:2222/api/v1/users \
      -H "Content-Type: application/json" \
      -d '{"username":"newuser","email":"new@example.com","package":"default","domain":"new.example.com"}'

The OpenAPI 3 document is served at <code>/api/v1/openapi.json</code>. See [docs/API.md](docs/API.md).

## Security

- Passwords: <code>scrypt</code> with a per-password salt and constant-time comparison.
- Sessions: 256-bit tokens, HttpOnly + SameSite=Lax cookies, server-side expiry and revocation.
- CSRF: synchroniser tokens on every state-changing form, plus <code>X-CSRF-Token</code> for JSON.
- Login throttling: 8 failures per IP/username per 10 minutes, feeding the brute-force monitor.
- Headers: CSP, <code>nosniff</code>, <code>SAMEORIGIN</code>, Referrer-Policy, Permissions-Policy.
- Authorisation: every query is scoped by level; mutations are gated per user and domain.
- File manager: canonicalised paths jailed to the account home.
- Audit log: actor, level, action, target, IP and timestamp for privileged operations.
- Telemetry: none. No licence server and no phone-home.

To report a vulnerability, please use GitHub private vulnerability reporting as described in
[SECURITY.md](SECURITY.md).

## Advanced operations

The second phase adds the operational depth audited from Webuzo:

- **Security Center** — nftables IP blocks, SSH hardening, root keys, password
  policy, country blocks, compiler/wheel groups, fork-bomb limits, SMTP egress,
  ModSecurity policy.
- **Mail Operations Center** — address diagnosis, Exim queue, delivery events,
  RBL/sender filters, routing, remote SMTP.
- **Backup Center** — local/SFTP/FTP/S3 destinations, scheduled jobs, retention,
  dry-run and real restore.
- **Plans & limits** — feature sets, resource limits, per-user systemd cgroups
  for PHP-FPM when CPU/memory limits are set.
- **PHP / Web Stack** — MultiPHP, INI, extensions, FPM tuning, Apache modules.
- **DNS Operations** — zone TTL, MX, templates, cleanup.
- **Live transfer** — cPanel/DirectAdmin SSH+rsync batch transfer.
- **Update Center**, **API keys + MCP**, **notification channels**, **reseller
  privilege plans**, **support access**, **AutoSSL**, **log center**, **process
  actions**, **storage destinations**, **panel branding/ACL** and **WebDisk**.
- **Application catalogue** — one visual catalogue with WordPress, Nextcloud,
  Joomla, Drupal, PrestaShop and Moodle; native installers for WP/Nextcloud and
  web installers where the project has no CLI. Resellers can install apps for a
  customer domain.
- **PostgreSQL**, **multi-server registry**, **demo accounts**, **shell/skeleton**.

See [docs/PLATFORM-FEATURES.md](docs/PLATFORM-FEATURES.md) for prerequisites and
explicit limitations (GeoIP, IO quotas, remote transfer DBs, translations).

## Compatibility

OpenAdmin is an independent implementation. It shares the <code>CMD_API_*</code> names, parameters and
response shape, the panel names and the <code>/home/&lt;user&gt;/domains/…</code> conventions — not code,
binaries, templates, icons or other assets. It is not a drop-in binary replacement for DirectAdmin.

See [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md) for the command matrix.

## Documentation

- [API](docs/API.md) — endpoints and response examples
- [Compatibility](docs/COMPATIBILITY.md) — DirectAdmin command matrix
- [Linux deployment](docs/LINUX-DEPLOY.md) — Nginx, Apache, OpenLiteSpeed, BIND, Exim, Dovecot
- [Migration import](docs/IMPORT.md) — cPanel and DirectAdmin archives
- [Webuzo audit](docs/WEBUZO-AUDIT.md) — feature gaps and QoL roadmap (read-only production audit)
- [Platform features](docs/PLATFORM-FEATURES.md) — Security Center, Mail Ops, backups, limits, MCP, WebDisk
- [CRUD audit](docs/CRUD-AUDIT.md) — resource-by-resource completeness and fixed gaps
- [User & reseller parity](docs/USER-RESELLER-PARITY.md) — full end-user toolbox, reseller domains/apps, visual app catalogue
- [Roundcube](docs/ROUNDCUBE.md) — mail client setup
- [Frontend reconstruction](docs/recon.md) — how the compatibility surface was recovered
- [Landing page source](site/README.md) — build and deploy the marketing site

## Contributing

Bug reports, compatibility notes and pull requests are welcome. The project has no runtime
dependencies; the test suite is plain <code>node --test</code>.

    node --test tests/*.test.mjs

The suite is **414/414 passing** locally and on the Debian container (Node 22,
no npm dependencies).

Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

OpenAdmin is released under the **GNU Affero General Public License v3.0 or later**.
See [LICENSE](LICENSE).

OpenAdmin is an independent project and is not affiliated with DirectAdmin or cPanel.
DirectAdmin and cPanel are trademarks of their respective owners.


### Build identification

Generate the immutable deployment descriptor before packaging and copy it next
to `package.json` in the installed tree. The runtime reads this file first.

    node tools/build-info.mjs
    scp build-info.json root@host:/usr/local/openadmin/build-info.json
