# Changelog

## 0.1.0 — 2026-12-25

- Initial release of `sovereign-payroll` (`spay`).
- Year-indexed 2024–2026 Federal (IRS Pub 15-T, FICA, Additional Medicare, FUTA) and 50-state + DC withholding & SUTA engine.
- W-2 employees (salary, hourly, overtime, supplemental, pre-tax 401k/HSA/Sec 125, post-tax, garnishments) and 1099-NEC contractors.
- Portal-ready filing packets: SSA `EFW2`, SUTA `ICESA` + CSV, `NACHA` ACH, Form 941/940/W-2/W-3/1099-NEC workpapers, and EFTPS / Louisiana LaTAP / LWC HiRE / 50-state Portal Entry Sheets.
- Remittance Tracker with PDF SHA-256 hashing, bank ACH matching, balanced `sovereign.gl-journal.v1` reconciliation, and period locking.
- Standalone CLI (`spay`), local-only Web UI (`127.0.0.1`), and `sovereign.module.v1` / `sovereign.payroll.v1` bolt-in contract.
