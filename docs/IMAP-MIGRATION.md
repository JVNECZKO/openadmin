# IMAP mailbox migration

`/user/imapsync` migrates one source IMAP mailbox into one owned destination
mailbox, with a preview before anything is copied.

## Preview

1. Enter the source host, source address and destination mailbox.
2. The panel validates the source address and that the destination belongs to
   the account.
3. It resolves the source host, rejects private/loopback addresses (SSRF), then
   probes IMAPS 993 and IMAP 143 with a strict TLS handshake for IMAPS.
4. The page shows the mapping, destination usage and the observed banner. It
   explicitly does not claim to have verified the source credentials.

## Run

After confirming the mapping, the user enters the source password. The password
is written to a mode-0600 temporary file and passed to `imapsync` with
`--passfile1`; it is never placed in argv, stored in SQLite, or echoed. The
temporary directory is removed in a `finally` block.

The job is recorded in `imap_jobs` as `complete` or `failed` with a bounded
output. Sandbox mode reports that `imapsync` is not installed instead of
pretending to migrate.

## Limits

- One source mailbox per operation; repeat for each address.
- Destination mailbox must be created first; package mailbox limits still apply.
- The destination password stays the local Dovecot wildcard used by the
  existing migration page; a full per-mailbox credential hand-off is a future
  improvement.
- Source hosts resolving to RFC1918/loopback are blocked.
