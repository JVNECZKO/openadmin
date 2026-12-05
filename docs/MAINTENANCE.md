# Maintenance mode

Admin → **Tryb serwisowy** (`/admin/maintenance`) blocks customer and reseller
panel access with a clear 503 page while keeping the login, health and public
status endpoints reachable.

## Behaviour

- Blocked: all panel routes for non-admin users, including `/user`,
  `/reseller` and `/admin` for anyone not an administrator.
- Allowed: `/login` and `/login/*`, `/logout`, `/healthz`, `/status`,
  `/status.json`, `/manifest.webmanifest`, `/sw.js`, `/offline` and static
  assets.
- When **Administratorzy zachowują dostęp** is checked, admins bypass the
  block. Without it, admins are blocked too, except `/admin/maintenance/` where
  they can turn the mode off.
- A configured `from` schedules the start only while the mode is enabled, and
  `until` automatically expires the state; a disabled window is not announced.
  The page refreshes every two minutes and does not leak customer data.

## API

`GET /healthz` remains available so external monitoring can distinguish a
maintenance window from a dead process. The public status page remains useful
to customers.

## Limits

- This is a panel-level maintenance mode, not a web-server vhost maintenance
  page. Customer sites keep serving.
- Sessions are not destroyed; after the mode is disabled, existing sessions
  work again.
- The message is stored as plain text and rendered escaped.
