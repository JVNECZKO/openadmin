# Encrypted backup uploads

User backups are created as ordinary local `tar.gz` archives for fast restore.
When upload encryption is enabled, the **copy sent to the remote destination**
is encrypted with AES-256-GCM first.

## Configure

`/user/backups` → **Szyfrowanie uploadu**:

1. enter a passphrase of at least 12 characters,
2. enable encryption,
3. save.

The passphrase is stored encrypted with the panel key so scheduled backup jobs
can encrypt without the user present. It is never rendered back into HTML.

## Format

`.tar.gz.oaenc`:

    magic "OAENC001" | salt 16B | IV 12B | ciphertext | GCM tag 16B

The key is derived with `scrypt` (N=16384, r=8, p=1) from the passphrase and a
random salt. Encryption and decryption stream the archive instead of loading it
into memory. A wrong passphrase fails authentication and never writes plaintext
(the temporary output is removed).

## Scope

- Only user-scope backups with a remote/local **destination** are encrypted for
  upload; the local archive remains available to the normal restore flow.
- Server-wide backups and backups without a destination are unchanged.
- The destination stores `.oaenc`; download it and decrypt with
  `decryptBackupFile`/your copy of the passphrase before extracting.
- Encryption protects storage and transport copies, not a compromised panel
  process that can read the stored passphrase.

## Limits

- Encryption is applied at upload time, not to the local backup directory.
- There is no automatic decrypt on restore from a remote destination. Decrypt a
  downloaded `.oaenc` with:

      OA_BACKUP_PASSPHRASE='…' openadmin backup-decrypt archive.tar.gz.oaenc restored.tar.gz

  The passphrase is read from the environment, never argv. The CLI refuses to
overwrite an existing output file.
