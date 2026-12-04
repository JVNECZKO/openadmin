# DNS cluster

Admin → **Klaster DNS** (`/admin/dns-cluster`) configures primary-to-secondary
zone replication.

## Primary

Each secondary is added as a host/IP. Saving a node:

1. stores it in `dns_cluster_nodes`,
2. writes the enabled hosts to `dns_cluster_peers`,
3. regenerates `named.conf.openadmin` with

       allow-transfer { <peers>; };
       also-notify { <peers>; };

4. deploys/reloads BIND through the normal deployment path when running as root.

The secondary must have a matching BIND `type slave` zone with the panel as its
master. The panel generates `named.conf.openadmin-secondary` with `type slave`
stanzas, the primary IP, allow-notify and optional TSIG key. Sync copies that
file with the zones; include it once from the secondary's `named.conf`. The
panel does not install BIND or rewrite the remote main named.conf automatically.

## TSIG

Set a TSIG key name, algorithm (`hmac-sha256`, `hmac-sha512` or `hmac-sha1`) and
base64 secret. The generated `named.conf.openadmin` then contains the key stanza
and `allow-transfer { key "name"; };` instead of an IP ACL. The secret is stored
encrypted and the rendered configuration is written with mode 0640. The secret
is never rendered back into HTML.

## Zone sync

- **Test SOA** queries the first zone's SOA at the peer.
- **Synchronizuj strefy** writes the secondary config, runs `rsync -az --delete`
  over SSH with the configured key, then `rndc reload` on the secondary.
- **Pobierz named.conf secondary** downloads the generated include file without
  exposing the TSIG secret in the HTML page. Host, SSH user, remote directory and
  key path are validated; the key path must be an absolute path without spaces.
- Status and last test time are stored per node.

## Failover readiness

The automation job `dns.health` runs every five minutes:

- probes the local BIND service and every secondary's SOA,
- stores the result in `dns_cluster_health`,
- alerts administrators when the primary is down (degraded) or no peer answers
  (critical).

**Sprawdź failover teraz** performs the same check on demand. This is
readiness/monitoring; it does not change the registrar delegation:

## Webhook controller

Configure a signed failover webhook. On a state transition the panel sends:

- `dns.failover.activate` when the primary is down and a secondary answers,
- `dns.failover.critical` when nothing answers,
- `dns.failover.healthy` on recovery.

The JSON contains the previous state and a `recommendation.point_ns_to` host.
The secret signs the body with `X-OpenAdmin-Signature: sha256=...`. A trusted
external controller can perform the NS change; the built-in registrar page can
do it directly for Porkbun/GoDaddy (see `docs/REGISTRAR.md`).

## Registrar failover

Multiple NS records at the registrar are the failover mechanism. This page
reports secondary health and replication status; it does **not** rewrite the
registrar delegation automatically. A deliberate NS change must be made at the
registrar after checking the secondary SOA.

## Limits

- `rsync`, `ssh`, `dig` and root on the primary are required for the operations
  that use them.
- The panel does not configure remote BIND zones or TSIG keys; use the existing
  BIND tooling on the secondary.
- Deletion removes transfer policy but does not delete remote zone files.
