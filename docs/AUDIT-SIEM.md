# Audit export and SIEM forwarding

Admin → **Audyt i SIEM** (`/admin/audit-export`) exposes the panel `audit_log`.

## Manual export

- Filter by date, action, level and free text (actor/target/IP).
- Download **JSON Lines** (`.jsonl`) or **CSV**; the export is capped at 1,000.
  CSV cells starting with `=`, `+`, `-` or `@` are prefixed with an apostrophe
  to prevent spreadsheet formula injection.
  rows per request and is never cached.
- The panel page shows the latest 200 matching events.

## Signed webhook

Configure an HTTP(S) endpoint and an optional HMAC secret. The secret is
encrypted with the panel key and never returned.

Each batch is sent as `application/x-ndjson` with:

- `X-OpenAdmin-Event: audit.batch`
- `X-OpenAdmin-Signature: sha256=<hex HMAC-SHA256(body, secret)>`

The cursor is stored in `audit_export_last_id`; it advances only after a 2xx
response. The durable job `audit.forward` runs every five minutes when enabled.
**Wyślij teraz** performs one batch immediately; **Wyślij test** sends a single
test event.

Private SIEM addresses (RFC1918/loopback) are blocked by the outbound policy
unless the administrator explicitly enables **Zezwól na prywatny adres SIEM**.
Keep that opt-in limited to a trusted network.

## Replay

Use **Replay zakresu do SIEM** with an explicit `from_id`/`to_id` range of at
most 1,000 rows. The request is a separate signed batch:

- `X-OpenAdmin-Event: audit.replay`
- `X-OpenAdmin-Batch: <uuid>` for SIEM-side deduplication
- `X-OpenAdmin-Signature` when a secret is configured

Replay does not move `audit_export_last_id`. Every attempt is recorded in
`audit_replays` with batch id, range, count, status and error.

## Retention

**Retencja audytu** accepts 7–3650 days (default 365). The daily job
`audit.retain` deletes rows older than the cutoff, but never rows later than the
export watermark (`audit_export_last_id`) when it is set. **Wyczyść teraz** runs
the same purge immediately. The purge itself writes an `audit.retention.purge`
event.

## Delivery limits

- Batches contain up to 200 rows.
- There is no automatic retry beyond the next scheduler tick; failed batches
  keep the cursor so they are retried.
- The webhook must accept NDJSON; the response body is not interpreted.
