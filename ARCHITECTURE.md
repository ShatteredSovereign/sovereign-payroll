# Architecture — sovereign-payroll

## Layer Boundaries

1. **`src/core/`**: Integer-cent money math (`money.ts`), structured errors (`errors.ts`), RFC-4180 formula-safe CSV (`csv.ts`), and fail-closed atomic filesystem + symlink/path-containment guards (`fs-atomic.ts`).
2. **`src/contract/`**: `sovereign.module.v1` / `sovereign.payroll.v1` manifest, shared `SuiteContextState` types, and non-destructive `payroll/` directory resolution and toggle state.
3. **`src/tax-tables/`**: Year-indexed 2024–2026 IRS Pub 15-T federal tables (`federal.ts`), W-4 Worksheet 1A (`w4-withholding.ts`), benefit caps / FUTA Schedule A (`federal-limits.ts`), 51-jurisdiction state registry (`states-data.ts`, `states.ts`), 2026 priority progressive brackets (`states-progressive.ts`), and SDI/PFML programs (`states-sdi.ts`).
4. **`src/engine/`**: W-2 pay stub tax computation (`withholding.ts`), annual benefit-cap enforcement (`benefit-caps.ts`), pay run / 1099-NEC contractor batch calculation with conservation tie-outs and idempotency keys (`calculator.ts`), >2% S-corp shareholder health insurance (`scorp-health.ts`), pay-period date invariants (`pay-dates.ts`), and historical register import (`register-import.ts`) with snake_case/alias header normalization (`register-headers.ts`), currency-safe amount parsing (`register-money.ts`), deterministic `runId` derivation (`register-runs.ts`), and `$0.00` GL tie-out (`register-tieout.ts`).
5. **`src/filings/`**: Fixed-width `EFW2` (512-byte, SSA Pub 42-007 positions), `ICESA` (275-byte) + SUTA CSV, `NACHA` ACH (94-char), Form 941/940/W-2/W-3/1099-NEC workpapers, and EFTPS/LaTAP/50-state Portal Entry Sheets.
6. **`src/remittance/`**: Non-destructive JSON store (`store.ts`) and balanced double-entry `sovereign.gl-journal.v1` accrual & remittance clearing reconciliation (`gl-reconcile.ts`).
7. **`src/client/`**: Multi-year client-file catalog, `clientId` / `engagementId` queries, idempotent YoY rollover, lossless additive schema migration, and SHA-256 masked `sovereign.payroll.client-archive.v1` binder export/verify.
8. **`src/profile/`**: Shared workspace `entity-profile.json` (`sovereign.entity-profile.v1`) with 64 KiB bounded reads, fail-closed validation, additive unknown-field preservation, and atomic writes.
9. **`src/support/`**: Offline Ed25519 `SOV1` verification, embedded production public key with file/env override, SKU gating, tamper-evident `license-activation.json` that re-verifies on every read and never returns email or the raw key, and the manual opt-in npm registry update check.
10. **`src/ui/`** & **`src/cli/`**: Standalone local HTTP UI (loopback only, 4-pointed crown emblem) with CSRF-protected setup, payroll, License & Updates, and EFTPS deposit packet views, plus `spay` CLI with `license status` / `license activate`, zero-telemetry `check-update`, >90-day offline hint, and interactive Star/Feedback links.

## Invariants

- All money is integer US cents (`Number.isSafeInteger`); zero floating-point totals.
- Every pay run enforces `netPay + preTax + employeeTaxes + postTax + garnishments === grossPay`.
- Every GL journal enforces `totalDebitsCents === totalCreditsCents > 0`.
- All untrusted key lookups use `ReadonlyMap`.
- All disk persistence uses temp-file + `fsync` + atomic `rename`.
