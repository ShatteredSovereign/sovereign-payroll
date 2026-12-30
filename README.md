<p align="center">
  <img src="media/icon.png" alt="Sovereign Crown Emblem" width="84" />
</p>

# sovereign-payroll

Zero-dependency, local-first US payroll engine, portal-ready filing packet generator, and remittance GL reconciler in TypeScript for Node.js, Grok Build, and the Sovereign Accounting suite.

Works **100% standalone** (own CLI `spay`, own local Web UI on `127.0.0.1`, own user-chosen data directory, zero runtime dependency on `sovereign-accounting`) **and** bolts into `sovereign-accounting` via the `sovereign.module.v1` / `sovereign.payroll.v1` contract.

## Part of Infinite Systems

This repository is the public, source-available source for Sovereign Payroll, a desktop-first payroll module from Infinite Systems. The desktop product uses **BYOK AI**: you bring your own API key.

- [Desktop product page](https://infinitesystems.org/products/payroll)
- [Live interactive browser sandbox](https://infinitesystems.org/demo/payroll) (no signup required)
- [Full CPA workflow sandbox](https://infinitesystems.org/demo/cpa-workflow)
- [Scale x Module pricing](https://infinitesystems.org/pricing)
- [Companion open-source packages](https://infinitesystems.org/open-source)

## Zero Money-Transmitter Architecture

`sovereign-payroll` never holds, debits, or transmits client payroll funds or tax deposits. Employers remit directly on official government portals (EFTPS, Louisiana LaTAP, LWC HiRE, state DOR/workforce portals) and upload NACHA ACH files directly to their own bank, then drop confirmation numbers and receipt PDFs back into the Remittance Tracker to clear Payroll Tax Liability accounts against Cash.

## Core Capabilities

- **Year-Indexed Federal + 50-State + DC Tax Engine (2024, 2025, 2026)**:
  - W-2 employees (salaried, hourly, 1.5x overtime, supplemental wages, pre-tax 401(k)/HSA/Section 125, post-tax deductions, garnishments) and 1099-NEC contractors.
  - IRS Notice 2008-1 >2% S-corporation shareholder health insurance: included in W-2 Box 1 and Box 14 (`S-Corp Health`), excluded from Box 3, Box 5, and FUTA wages.
  - Deterministic IRS Pub 15-T percentage-method federal withholding, Social Security wage base caps ($168,600 / $176,100 / $184,500), Medicare + Additional Medicare (> $200,000), and FUTA (0.6% net on $7,000 cap).
  - Schema-driven 50-state + DC registry (all 9 no-income-tax states, Louisiana 2024 graduated brackets + 2025/2026 **3.09% payroll withholding** (LDR formula; 3.00% is the IT-540 income-tax rate), TY2026 graduated brackets for the remaining progressive states, plus configurable employer SUTA rates).
  - TY2025 Pub 15-T withholding standard deduction remains `$15,000` / `$30,000` / `$22,500`; TY2026 Pub 15-T uses `$16,100` / `$32,200` / `$24,150`.
  - Exact integer-cent money math (no floats) with automatic conservation tie-outs and content-based idempotency keys.
- **Portal-Ready Filing & Remittance Packets**:
  - **SSA `EFW2`** 512-byte fixed-width flat files (`RA/RE/RW/RO/RS/RT/RU/RV/RF`) using SSA Pub 42-007 1-indexed positions.
  - **SUTA `ICESA`** 275-byte fixed-width (`A/E/S/T/F`) and formula-safe CSV quarterly wage files.
  - **`NACHA` ACH** 94-character PPD direct-deposit batch files (10-line blocked).
  - **Form 941 / 940 / W-2 / W-3 / 1099-NEC** workpapers.
  - Box-by-box **Portal Entry Sheets** for **EFTPS**, **Louisiana LaTAP (Form L-1 quarterly & L-3 annual)**, **Louisiana LWC / HiRE SUTA**, and all 50 states + DC.
- **Historical Register Import**:
  - `spay payroll import-register` accepts camelCase or snake_case CSV/JSON registers, including common aliases (`fit`, `gross_wages`, `oasdi_ee`) and currency-formatted amounts.
  - When `run_id` is omitted, each pay date or period derives a stable `runId` such as `run-2026-01-15`, so re-importing the same file is idempotent.
- **Remittance Tracker & Double-Entry GL Reconciliation**:
  - Records portal confirmation numbers, filing dates, paid amounts, and SHA-256 hashes of confirmation receipt PDFs.
  - Matches remittances against bank ACH debits, emits balanced `sovereign.gl-journal.v1` journal payloads, and locks reconciled periods.
- **Bolt-In Contract (`sovereign.module.v1`)**:
  - `contract: 'sovereign.module.v1'`, `moduleContractTag: 'sovereign.payroll.v1'`, `id: 'local-payroll'`.
  - Non-destructive storage under `<activeBooksPath>/payroll/`. Toggling the module OFF never deletes data.

> **Source-Available for public code audit, math verification, and non-commercial evaluation.** This repository is part of Sovereign Suite, which is commercial software, not a free MIT npm package. For production or commercial use, get the official Sovereign Suite desktop installer and a license at https://infinitesystems.org.

## Quick Start (Standalone CLI)

```bash
npm install
npm run build

# Initialize a standalone payroll folder
node dist/cli/bin.js init --dir ./my-company --company "Bayou LLC" --year 2026
node dist/cli/bin.js employee add --dir ./my-company --id e1 --name "Jane Doe" --ssn-last4 1234 --pay-type salary --rate-cents 6000000 --frequency monthly --filing-status single --state LA --gt-2pct-shareholder --s-corp-health-annual-cents 720000
node dist/cli/bin.js run --dir ./my-company --run-id JAN --pay-date 2026-01-27 --period-start 2026-01-01 --period-end 2026-01-31
node dist/cli/bin.js payroll import-register --dir ./my-company --file ./history.json --flag-variances
node dist/cli/bin.js payroll import-register --dir ./my-company --file ./register.csv
node dist/cli/bin.js contractor add --dir ./my-company --id k1 --name "Pat Vendor" --tin-last4 4444 --state TX
node dist/cli/bin.js w2 --dir ./my-company --json
node dist/cli/bin.js futa --dir ./my-company --json

# Inspect module manifest & status
node dist/cli/bin.js manifest
node dist/cli/bin.js status --dir ./my-company

# Generate EFTPS & Louisiana LaTAP Portal Entry Sheets
node dist/cli/bin.js packets --dir ./my-company --quarter 1

# Launch local-only Web UI (127.0.0.1)
node dist/cli/bin.js ui --dir ./my-company --port 4175 --open

# Activate a SOV1 license offline (embedded production public key)
node dist/cli/bin.js license activate '<SOV1-key>' --dir ./my-company
node dist/cli/bin.js license status --dir ./my-company --json
```

The local Web UI uses the Sovereign Flagship Design System: Dark Obsidian by default with a Crisp Paper-Light toggle remembered in this browser, the original 4-pointed Sovereign Crown emblem, Ctrl+K quick jump, an interactive pay-run inspector, withholding / FICA / state tax breakdown, Form 941 / 940 / W-2 summary previews, an EFTPS Tax Deposit packet, a License & Updates panel, and a replayable onboarding tutorial (Replay Tutorial in the header).

A business owner or CPA can complete setup in the browser with no CLI commands: Company Setup (reads and writes shared `entity-profile.json`, plus filing address, contact, SSA user ID, and state account numbers), Employee Setup with masked SSN, address, W-4 and state withholding elections, and CSV import, Contractor Setup, Run Payroll with gross-to-net preview, posting, and printable Form 941 / 940 / W-2 / W-3 worksheets plus EFW2, state unemployment wage files, NACHA, EFTPS deposit packets, and the `sovereign.gl-journal.v1` journal, plus License & Updates. Filing downloads stop and name any missing required field instead of inventing employer or employee facts. `spay ui` accepts `--host` (loopback only), `--port`, `--open`, and `--public-key-file`. License status reports a key fingerprint only; email and the raw SOV1 key never appear in CLI, UI, or API output. After the 2-year update window, the perpetual offline fallback stays active. Check for Updates runs only when clicked.

## Zero Telemetry & Manual Updates

- Zero background network calls, zero telemetry, zero analytics.
- Run `spay check-update` (or `spay check-update --json`) to manually check the npm registry.
- Builds older than 90 days print a single offline hint on interactive TTY stderr only (never in CI, pipes, or `--json`).

## Known Limits & Scope

- **No tax advice / no fund custody**: Employers and CPAs are solely responsible for verifying all figures before submitting on government portals or bank ACH portals.
- **State withholding & local taxes**: State tables model statutory/effective withholding rules and require employers to enter their state-assigned SUTA experience rate; municipal/local payroll taxes (e.g. NYC, OH RITA, PA EIT) are not yet modeled in v0.1.0.
- **No direct government e-file transmission**: Generates portal-ready upload files and entry sheets; direct IRS MeF transmission is out of scope for v0.1.0.

## License

**Source-Available (Infinite Systems Commercial License)** — public and auditable for inspection and math verification; production/commercial use requires a Sovereign Suite license from https://infinitesystems.org.

Copyright (c) 2026 Infinite Systems, LLC. See [LICENSE](LICENSE).