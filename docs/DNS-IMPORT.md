# DNS zone import and diff

Admin → **Import strefy DNS** (`/admin/dns-import`) compares an external zone
with the panel's records and requires an explicit preview before writing.

## Sources

- **BIND text** — paste the zone file. Accepted types: A, AAAA, CNAME, MX, TXT,
  SRV, CAA, NS.
- **Cloudflare API** — a Bearer token with `Zone.DNS.Read` (and `Zone.Read` when
  the zone id is not supplied). The panel resolves the zone by name or uses the
  provided id, fetches at most 1000 records and never writes to Cloudflare.
- **Route53 JSON** — the output of `aws route53 list-resource-record-sets`.
  Alias records are skipped explicitly; TTL and MX priorities are preserved.

Downloads use the outbound HTTP policy and are size-capped. Private/loopback
Cloudflare endpoints are not accepted.

## Preview

The diff groups records by `name + type`:

- `dodany` — absent in the panel, will be inserted,
- `zmieniony` — same name/type, different values/priority/TTL,
- `usunięty` — present only in the panel,
- `bez zmian` — identical.

Applying **never removes missing records by default**. The removal checkbox must
be selected explicitly. A plan is stored server-side, bound to the admin who
created it, and expires after 30 minutes.

## Apply

Apply replaces only the affected `name + type` groups, rebuilds the BIND zone and
runs the DNS apply step. The audit log records the domain and change count. An
expired or already-applied plan is rejected.
