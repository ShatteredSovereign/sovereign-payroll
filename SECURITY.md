# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories at:
https://github.com/ShatteredSovereign/sovereign-payroll/security/advisories/new

## Security Design

- 100% local execution, zero telemetry, zero fund custody.
- Local Web UI binds strictly to loopback (`127.0.0.1`, `::1`, or `localhost`) and refuses any other `--host` with exit 2. HTTP responses redact employee/contractor bank routing and account numbers to last-4, omit full SSNs and TINs, and mask EINs. Browser forms require a CSRF token and a same-origin Origin or Referer.
- **Authenticated Encryption at Rest (`sovereign.vault.v1`):** `payroll-store.json` is encrypted with Node.js built-in `node:crypto` **AES-256-GCM** using fresh 12-byte random IVs, 16-byte authentication tags, and AAD bound to `sovereign-payroll:payroll-store:v1`, written atomically with `0o600` permissions.
  - **Key configuration priority:** explicit `vaultKey` option -> `SOVEREIGN_PAYROLL_KEY` / `SOVEREIGN_VAULT_KEY` environment variable -> external machine-local `0o600` keyfile (32 random bytes, HKDF-SHA256 derived).
  - **S7-09 key separation:** the default keyfile is never stored in the data directory. It lives in `SOVEREIGN_KEY_DIR` (rejected with `VAULT_KEY_LOCATION` if it resolves inside the data directory), otherwise `XDG_CONFIG_HOME/sovereign-suite/keys` (`~/.config/sovereign-suite/keys` on POSIX, `%LOCALAPPDATA%\sovereign-suite\keys` on Windows). The filename is `sovereign-payroll-<sha256-16>.key`, derived from the canonical data directory; the key directory is `0o700` and symlinked key directories are rejected. Copying or backing up the data directory alone therefore does not include the decryption key. Explicit `keyFilePath` / `SOVEREIGN_VAULT_KEYFILE` paths must also be absolute and outside the data directory.
  - **Legacy co-located key:** a pre-S7-09 `<dataDir>/.vault.key` is copied to the external key directory (`0o600`), verified, and then removed from the data directory (overwritten before unlink on POSIX). If no available key can decrypt the encrypted store, the co-located key is left in place and the operation fails closed.
  - **Backup note:** the external keyfile is required to decrypt. Back it up separately from the data directory; losing it makes the encrypted store unreadable unless a passphrase env var was used.
  - **Strict / production mode:** set `SOVEREIGN_VAULT_REQUIRE_KEY=1` (or `{ requireExplicitKey: true }`) so no local keyfile is created and missing keys fail closed with `VAULT_KEY_REQUIRED`.
  - **Legacy migration:** older plaintext `payroll-store.json` files are automatically migrated atomically to AES-256-GCM on load (or via `migratePayrollStoreToEncrypted`).
- Path traversal containment, cross-platform symlink rejection, atomic file writes, and CSV formula injection neutralization are enforced across all file operations.
