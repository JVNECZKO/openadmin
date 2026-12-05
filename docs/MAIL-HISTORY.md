# Mail deliverability history

Every **Sprawdź dostarczalność** run records one snapshot in
`mail_auth_history`: domain, weighted score, grade and SPF/DKIM/DMARC presence.
The diagnose tab shows the last 20 snapshots, including the current run.

## What it is useful for

A single check answers "is DNS correct now"; the history answers "did it get
worse after a DNS or mail change". Compare scores and the SPF/DKIM/DMARC flags.

## Delivery trend

The diagnose tab also aggregates `mail_events` by day for a selected domain:
delivered, deferred, failed, total and failure rate for the last 14 days. This
is the operational trend behind the authentication snapshots.

## Storage

- domain,
- score 0–100 and grade,
- SPF/DKIM/DMARC booleans,
- checked_at.

Snapshots are written by the admin diagnose action only; no background DNS
queries are added.

## Limits

- The score follows the existing deliverability checks; RBL results in sandbox
  are skipped.
- History keeps the latest 200 snapshots per domain; older rows are pruned
  when a new snapshot is written.
- A missing history row does not mean DNS was wrong — only that no diagnose
  run was recorded.
