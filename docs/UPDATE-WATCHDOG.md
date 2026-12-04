# Update health watchdog

After a panel update is committed, OpenAdmin keeps the previous file tree for a
grace window and runs the `update.watchdog` job every five minutes.

## Decision

`watchdogDecision` exposes the pure rule:

- no rollback files → clear;
- health OK and within the one-hour grace → wait;
- health OK and past grace → remove the old tree and clear state;
- health failed → rollback the swapped paths and restart the panel (when the
  running process can schedule it);
- already rolled back → do nothing.

Health is `GET http://127.0.0.1:<OA_PORT>/healthz` with a three-second timeout.

## State

The retained tree and swapped path list live in the `update_watchdog` setting.
A successful rollback writes `updates.watchdog.rollback` to the audit log. If the
restart cannot be scheduled, the rollback remains on disk and the event reports
`restarting: false`; restart the service manually.

## Limits

- The watchdog only covers panels in this process's data directory; it does not
  roll back OS package updates.
- The previous tree is kept for one hour after a healthy commit; disk usage is
  bounded by that tree until it is cleared.
- A health endpoint that answers 2xx is treated as healthy even if a specific
  feature is broken; the smoke test remains the deeper check.
