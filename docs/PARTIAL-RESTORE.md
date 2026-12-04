# Self-service file and database restore

Customers can restore a single file or one owned database from an existing
account backup without asking an administrator for a full-account restore.

## Flow

1. **Backups → Przywróć plik/bazę** (`/user/backups/<id>/restore`).
2. The panel verifies the backup belongs to the signed-in user and, when the
   record has a SHA-256, verifies the archive hash.
3. Files are listed as paths under `homes/<username>/`. Choose the target path
   inside the account (defaults to the same path) and confirm.
4. Database dumps are listed as `databases/<db>.sql`; only databases recorded as
   owned by the account can be restored.
5. Extraction uses `tar -xOzf` for exactly one archived entry. Symlinks and
   special entries are excluded from the list. The file is written atomically
   through a temporary file and a rename inside the tenant path resolver.
6. Database SQL is imported through the MariaDB client with credentials passed
   via the panel's protected environment, never argv.

## Safety

- A full-account restore is still available separately; this feature never
  replaces the whole home or the panel database.
- File paths are constrained by `resolveUserPath`; `..`, absolute paths and
  symlink targets cannot escape the tenant home.
- The database must already exist and belong to the user; the dump replaces its
  contents.
- Audited actions: `backup.restore.file`, `backup.restore.database`.
