# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories at:
https://github.com/ShatteredSovereign/sovereign-payroll/security/advisories/new

## Security Design

- 100% local execution, zero telemetry, zero fund custody.
- Local Web UI binds strictly to `127.0.0.1` and redacts employee/contractor bank routing and account numbers to last-4 only on all HTTP responses.
- **Authenticated Encryption at Rest (`sovereign.vault.v1`):** `payroll-store.json` is encrypted with Node.js built-in `node:crypto` **AES-256-GCM** using fresh 12-byte random IVs, 16-byte authentication tags, and AAD bound to `sovereign-payroll:payroll-store:v1`, written atomically with `0o600` permissions.
  - **Key configuration priority:** explicit `vaultKey` option -> `SOVEREIGN_PAYROLL_KEY` / `SOVEREIGN_VAULT_KEY` environment variable -> machine-local `0o600` `.vault.key` keyfile (32 random bytes, HKDF-SHA256 derived).
  - **Strict / production mode:** set `SOVEREIGN_VAULT_REQUIRE_KEY=1` (or `{ requireExplicitKey: true }`) so no local keyfile is created and missing keys fail closed with `VAULT_KEY_REQUIRED`.
  - **Legacy migration:** older plaintext `payroll-store.json` files are automatically migrated atomically to AES-256-GCM on load (or via `migratePayrollStoreToEncrypted`).
- Path traversal containment, cross-platform symlink rejection, atomic file writes, and CSV formula injection neutralization are enforced across all file operations.
