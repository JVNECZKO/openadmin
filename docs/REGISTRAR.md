# Registrar delegation

**Admin → Rejestrator** (`/admin/registrar`) stores registrar API credentials
and can change a domain's nameservers.

## Providers

- **Porkbun**: `POST /api/json/v3/domain/updateNs/<domain>` with `apikey`,
  `secretapikey` and `ns[]`.
- **GoDaddy**: `PATCH /v1/domains/<domain>` with `sso-key <key>:<secret>` and
  `nameServers[]`.

Credentials are encrypted with the panel key and the secret is never rendered
back to HTML. At least two valid nameservers are required.

## Manual delegation

The manual form selects an owned domain, validates 2–4 nameservers and sends the
registrar request. It performs the real registrar change; there is no dry run.

## Automatic failover

When **Automatycznie przełączaj delegację NS** is enabled, the DNS health job
(`dns.health`, every five minutes) reacts to a healthy→degraded transition:

1. picks a secondary that answered SOA,
2. builds `[secondary, ns2]` (deduplicated, valid hostnames),
3. updates every domain through the registrar API,
4. records the result in `dns_cluster_health` and sends it in the signed failover
   webhook.

The guard prevents repeating the update on every tick while the state stays
degraded. Recovery does not automatically restore the primary delegation; that
is a deliberate manual decision.

## Limits

- Only Porkbun and GoDaddy are implemented.
- Registrar API outages surface as HTTP errors; the secondary DNS may still be
  serving while delegation remains unchanged.
- No registrar-side dry-run is available. Check the secondary SOA first.
