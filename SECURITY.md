# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories at:
https://github.com/ShatteredSovereign/sovereign-payroll/security/advisories/new

## Security Design

- 100% local execution, zero telemetry, zero fund custody.
- Local Web UI binds strictly to `127.0.0.1`.
- Path traversal containment, cross-platform symlink rejection, atomic file writes, and CSV formula injection neutralization are enforced across all file operations.
