# Maintenance windows for panel updates

The Update Center can restrict signed panel updates to a daily maintenance
window.

## Configure

1. Open **Admin → Update Center**.
2. In **Okno serwisowe**, enable the restriction, choose the IANA timezone and
   the start/end time.
3. Save. The window applies every day, including intervals that cross midnight
   (for example `23:00–01:00`).

## Behaviour

- **Inside** the window, the normal **Zastosuj** action is available.
- **Outside** the window, the update result shows **Wymuś aktualizację** with an
  explicit confirmation. The server still rejects a plain apply; only
  `force=1` from that confirmation bypasses the gate.
- The window is advisory for `dry-run` and does not interrupt an update that has
  already started. The existing update job still performs backup, staging,
  syntax checks, restart, smoke tests and automatic file rollback on failure.
- Disabling the window removes the restriction.

The helper is pure and covered by `tests/update-window.test.mjs`; the UI
persistence is covered by `tests/smoke.test.mjs`.
