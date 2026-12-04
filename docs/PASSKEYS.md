# Passkeys and break-glass access

OpenAdmin 1.1.0 adds platform passkeys (WebAuthn) as an alternative second
factor and a one-time emergency recovery link.

## Requirements

- The panel must be served over HTTPS (the system origin, including a trusted
  reverse proxy, is the RP origin). A bare IP is accepted by some browsers, but
  a DNS hostname is recommended.
- A platform authenticator (Touch ID, Windows Hello, Android biometrics) or a
  hardware security key that supports ES256, RS256 or EdDSA.
- The `panel_version`/RP hostname must stay stable. Changing the domain changes
  the WebAuthn RP ID and existing credentials no longer match.

## Enroll a passkey

1. Sign in and open **Account → Two-factor authentication → Passkeys and
   recovery** (`/user/passkeys`).
2. Enter the panel password and a device label.
3. Confirm the system prompt. Only the public key is stored in SQLite; the
   private key never leaves the authenticator.

At the next password login, the 2FA screen offers **Sign in with passkey** in
addition to TOTP/recovery codes.

## Break-glass link

The same page can generate a one-time link valid for 24 hours. It is displayed
once. Opening it lets the account owner set a new password, disables TOTP and
deletes all passkeys for that account, then invalidates every panel session.
Store the link offline; anyone with the link can perform this recovery.

The link is stored as a SHA-256 hash. It is not printed in logs or the audit
trail.

## Operational recovery

If nobody can sign in and no break-glass link exists, use the CLI on the server:

    sudo -u openadmin openadmin passwd <username>

Then sign in and enroll a new passkey or TOTP device.

## Limitations

- Attestation provenance is not asserted; registration trusts the public key
  returned by the authenticator after challenge/origin/RP checks.
- User verification is requested but browsers may return a passkey without it;
  the server requires user presence and a valid signature.
- The passkey UI is not available in the demo sandbox without a browser
  authenticator; the server-side verifier and recovery flow are covered by
  tests.
