# Container deployment

A dependency-free image and compose file are included for evaluation and
single-container deployments.

## Quick start

```bash
cp .env.example .env
# edit .env: set OA_ADMIN_PASSWORD and OA_SERVER_NAME
docker compose up -d --build
docker compose logs -f openadmin
```

Open `http://127.0.0.1:2222`. The named volume `openadmin-data` keeps SQLite,
backups, sessions and the generated `secret.key`.

For an isolated demo with a separate port/volume:

```bash
docker compose -f docker-compose.demo.yml up --build
# http://127.0.0.1:2223
```

## Image properties

- Node 22.5 slim, no `npm install`, no runtime dependencies.
- Runs as UID/GID `10001`, not root, with a read-only root filesystem,
  `no-new-privileges`, all capabilities dropped and a 64 MiB `/tmp` tmpfs.
- Writes persistent data only to `/var/lib/openadmin`.
- Non-root `HEALTHCHECK` hits `/healthz`.
- Only port 2222 is exposed.

## Limits

- The image defaults to `OA_PROVIDER=sandbox`: real files and SQLite, simulated
  systemd/BIND/Exim. Full Linux provider operations require host integration
  (systemd, BIND, mail, MariaDB) and are not a supported single-container mode.
- Do **not** mount the Docker socket or run the container privileged.
- A bind mount must be writable by UID 10001; the named volume handles ownership.
- Terminate TLS in a reverse proxy or set `OA_HTTPS` with mounted certificate
  files; the container does not include a certificate manager.
- Back up the named volume and the `secret.key` inside it.
