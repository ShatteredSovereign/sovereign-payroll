# Changelog

## Unreleased

### Fixed

- Printable W-2 and W-3 worksheets now include boxes 7 through 14, the employer state ID, and an EIN formatted as 72-8419203.
- Ohio 2026 withholding uses the published employer computer formulas, including the August 1, 2026 rate change.
- Payments recorded on the dashboard are applied to Form 941 and Form 940 line 13 from the quarter or year the user chooses.
- Printable forms open in the same window with a Back to Payroll link, including when a new window is blocked.
- The LAWATS and ICESA spreadsheet is available for every quarter, and export labels stay on one line.
- Filing exports no longer invent an employer street, city, ZIP, contact email, SSA user ID, or state unemployment account. Missing required fields stop the download and name the Company Setup or Employee Setup items to fill in.
- Form 941 line 1 now counts employees paid for the period that includes March 12, June 12, September 12, or December 12. Printable 941, 940, W-2, and W-3 worksheets show dollar amounts and the IRS lines that were previously omitted, including Form 941 line 16 and Form 940 lines 13 through 16.
- Form 940 and other IRS due dates that fall on a Saturday, Sunday, or District of Columbia legal holiday roll forward to the next business day. The 2026 Form 940 due date is February 1, 2027.
- Employee setup now collects address, state withholding elections, W-4 Step 4(c) extra federal withholding, and SDI/PFML exemption. Pay-run registers show SDI/PFML. Table headers and amounts stay on one line at a 1024-pixel window.
- Employee SSNs and bank routing numbers are checked against SSA and ABA rules, including repeating numbers such as 111-11-1111 and routing numbers such as 900000001.

### Added

- TY2026 graduated withholding brackets for Alabama, Arkansas, Connecticut, Delaware, Hawaii, Kansas, Maine, Missouri, Montana, Nebraska, New Mexico, North Dakota, Oklahoma, Rhode Island, South Carolina, Vermont, and West Virginia, using Tax Foundation rates and brackets as of January 1, 2026.

### Fixed

- Payroll register CSV import now maps real-world corpus headers such as `gross_cash_wages`, `gross_cash_pay`, `cash_wages`, `gross_earnings`, `health_insurance_2pct_shareholder`, `federal_income_tax_withheld`, `employee_social_security`, `employer_social_security`, and `futa_tax`.
- Computed federal (and state) income-tax withholding now includes IRS Notice 2008-1 / Pub 15-B >2% S-corporation shareholder health insurance in taxable wages, while FICA and FUTA stay on cash wages. Historical register import still preserves the actual withheld amounts.

### Added

- IRS Notice 2008-1 >2% S-corporation shareholder health insurance (`isGreaterThan2PercentShareholder`, per-period or annual cents). Amounts flow to W-2 Box 1 and Box 14 (`S-Corp Health`) and stay out of Box 3, Box 5, and FUTA wages. CLI: `employee add --gt-2pct-shareholder`, `run`, and `w2`.
- Historical payroll register import (`importPayrollRegister` / `spay payroll import-register`) for CSV and JSON. Imported runs keep actual FIT/SIT/FICA/net amounts instead of recomputing Pub 15-T, validate conservation, and can flag FIT variances.
- Native snake_case and real-world payroll register CSV headers (`run_id`, `pay_date`, `gross_pay`, `fit`, `oasdi_ee`, and related aliases), BOM/currency cleaning, deterministic auto-derived `runId` values when `run_id` is omitted, optional `--run-id`, and strict `$0.00` gross-to-net plus GL journal tie-out diagnostics.
- Pay dates may fall before period end (for example monthly payroll paid on the 27th). `payDate` before `periodStart` and reversed periods still fail closed.
- 1099-NEC contractor CLI parity: `spay contractor add|list|pay|1099-nec` with `--json`.
- Form 940 / `spay futa` worksheets separate base FUTA (0.6% / $42.00 at the $7,000 wage base) from Schedule A credit reduction, with statutory notes and `--credit-reduction-ppm` / API overrides.


- Local browser UI **License & Updates** panel: PII-free license status (tier, licensed modules, updates window / perpetual fallback), the embedded production Ed25519 verification key, CSRF-protected SOV1 activation that rejects malformed keys, and a strictly user-initiated **Check for Updates** action with zero background phone-home.
- Local browser UI **EFTPS Tax Deposit** section: per-run federal deposit liability (income tax withheld, employee + employer Social Security and Medicare, total EFTPS amount), deposit schedule and due date, IRS tax type codes `94105` / `94005`, and Print / Download EFTPS Deposit Packet.
- Local UI form posts accept Chrome `Origin: null` only when `Referer` or `Sec-Fetch-Site: same-origin` proves the request came from the loopback dashboard; CSRF tokens remain required. Referrer-Policy is `same-origin` so same-origin posts keep a usable Origin.

- Interactive local Web UI forms for Company Setup, Employee Setup (including CSV import), Contractor Setup, and Run Payroll with gross-to-net preview, posting, and pay stub / Form 941 / W-2 / NACHA / GL journal exports. Forms use CSRF tokens, same-origin checks, and HTML escaping. SSNs, TINs, EINs, and bank numbers stay masked on display and are never written into HTML attributes.
- Shared workspace `entity-profile.json` (`sovereign.entity-profile.v1`) with bounded reads, fail-closed validation, and atomic writes so company identity entered in `sovereign-accounting` or another sibling module pre-fills payroll setup.
- Canonical cross-suite `sovereign.entity-profile.v1` reader/writer: `schema`/`schemaVersion`, `legalName`/`entityName`, object or string `address`, normalized `entityType`, EIN/TIN `XX-XXXXXXX`, `stateRegistrations`, and additive preservation of unknown sibling keys (`clientId`, `salesTax`, `fixedAssets`, `workpapers`). `spay profile [--json]` and `GET /api/entity-profile` emit masked identifiers only.
- `spay ui --host` (default `127.0.0.1`, exit 2 for non-loopback), `--port`, and `--open` (cross-platform browser open, no-op in CI or headless sessions). The UI keeps running when stdin is closed. Unknown `spay ui` flags exit 2.
- Zero-config offline Ed25519 `SOV1` license activation: embedded Infinite Systems LLC production public key, `spay license status` / `spay license activate <key>`, PII-free tamper-evident `license-activation.json` (fingerprint only in CLI/UI/API output), 2-year update window with perpetual offline fallback, and a CSRF-protected activation form in `spay ui`. `--public-key-file` and `SOVEREIGN_LICENSE_PUBLIC_KEY` override the embedded key for tests and operators.

### Security

- Client-binder archives now deep-mask every nested SSN, EIN, TIN, routing number, bank account, direct-deposit account, and state employer / SUTA / withholding account across payroll files, pay runs, filings, remittances, and contractor batches. Raw dashed SSNs and EINs under unknown fields are masked unless `includeSensitive` is explicitly requested. `verifyClientPayrollArchive` scans the entire archive JSON and fails closed if any unmasked identifier or account number remains.
- Archive masking now normalizes field names (lowercase, strip `_` and `-`) so snake_case and alias keys such as `routing_number`, `account_number`, `acctNumber`, `aba`, `tax_id`, and `socialSecurityNumber` are treated as secrets. Numeric identifiers, arrays of sensitive values, and undashed 9-digit SSNs are masked, and `verifyClientPayrollArchive` rejects those same unmasked forms.
- Archive masking and verification now treat normalized `acct_no` and `account_no` as bank account secrets.
- Repeat YoY rollover now requires both `fileId` and `clientId` before returning an existing target file, and fails closed on a cross-client `fileId` collision or a rollover pointer that resolves to another client's file.
- Repeat YoY rollover re-checks the stored link hash and the target file tax year before returning an existing rolled-over file, and fails closed on mismatch.

### Fixed

- Exporting a client-binder archive for a `clientId` with no payroll files now fails closed with `NOT_FOUND` instead of returning an empty passing archive.
- YoY rollover no longer carries employees, contractors, deductions, or benefit plans whose `clientId` belongs to a different client.
- Client-binder archive export now applies the same strict `clientId` filter so mismatched inner records are never included in another client's archive.

- Client-file YoY linking: optional `clientId` / `engagementId` on payroll client files, pay runs, and Form 941 / 940 / W-2 filing records (omitted fields stay backward-compatible). `listClientPayrollFiles` and `listClientYears` return deterministic client-scoped results sorted by tax year.
- Idempotent YoY rollover (`rolloverClientPayrollYear` / `rolloverPayrollFile`) carries active employees, W-4 / state / LA L-4 elections, SUTA rates, employer tax identifiers, and recurring deductions / benefit plans into `targetTaxYear` (default `sourceTaxYear + 1`). Terminated employees are excluded and listed in the rollover summary. YTD wage, tax, and deduction accumulators reset to `0`. Prior-year files stay immutable. Repeating the same `(clientId, sourceTaxYear, targetTaxYear)` returns the existing rolled-over file. Missing source years and `targetTaxYear <= sourceTaxYear` fail closed.
- Lossless additive schema migration (`migratePayrollClientFile` / `migratePayrollClientCatalog`) fills required defaults and preserves unknown fields on older or newer client-to-CPA handoff records.
- Masked SHA-256 client-binder archive (`sovereign.payroll.client-archive.v1`) exports years, payroll files, pay runs, 941 / 940 / W-2 summaries, and rollover links with per-artifact and manifest digests. SSNs and EINs are masked by default (`***-**-1234` / `**-***6789`). `verifyClientPayrollArchive` rejects schema mismatch, tampered digests, altered payloads, and unmasked TINs.
- CPA audit P1: Louisiana Head of Household and L-4 code `0`, USVI FUTA credit reduction, TY2025 SDI/PFML rates, California Method B and New York Method II withholding, TY2025 EFW2 blank reserved fields, and RS state employer account numbers.
- Spec A/C payroll engine: TY2025 Pub 15-T standard deduction stays `$15,000/$30,000/$22,500`; TY2026 Pub 15-T uses `$16,100/$32,200/$24,150`. Louisiana payroll withholding is **3.09%** (not the 3.00% IT-540 rate). 2020+ W-4 Steps 2–4, 401(k)/HSA/FSA caps, Form 940 Schedule A FUTA credit reduction, 10 priority progressive 2026 states, and 15 active SDI/PFML programs.
- SSA EFW2: records are placed by Pub 42-007 1-indexed positions (RA company name 38–94, submitter name 217–273, RW wages 188–198) and now include RO/RS/RU/RV plus Box 12/13. Portal sheets format amounts with thousands separators; unreasonable hour counts report the 0–1000 cap.
- npm package contents: the published tarball now includes `SECURITY.md` alongside `README.md`, `LICENSE`, and `CHANGELOG.md`, and explicitly excludes source maps (`*.map`) and `*.tsbuildinfo` build metadata.
- CLI payroll workflow: `spay employee add`, `spay employee list`, and `spay run` add W-2 employees and calculate/record a pay period without the Web UI, using the same `<dir>/payroll/payroll-store.json` store, period locks, and pay-run engine. Inputs are validated fail-closed (unknown/duplicate flags, bad ids, last-4, enums, states, cents, hours, and calendar dates) with `CODE: message` errors and exit 2. `spay run` supports `--employee`, `--hours`, `--overtime`, `--supplemental-cents`, `--period-key`, and `--dry-run`, and rolls each paid employee's YTD forward in the same atomic write. `employee list` omits direct-deposit bank details.
- `spay --help` now lists `spay support-info` with the `spay` prefix.
- Zero-PII Support Info: `support-info [--json] [--license-file <path> --public-key-file <path>]` prints app, exact package version, short build SHA, tax/rules pack version, entitlement tier, license type, entitled-through date, and OS/arch/Node only. The local Web UI gains a collapsed **Support Info** panel with **Copy Support Info** and an `mailto:support@infinitesystems.org` link carrying only that header. No telemetry, no network calls.
- Offline Ed25519 license entitlement support (`src/support/licensing.ts`): verifies `SOV1.<payload>.<signature>` keys and reads `license_type`, `entitled_through`, and `snapshot_branch`; `isVersionEntitled(releaseDate, releaseSemver, entitlement)` allows releases dated on or before `entitled_through` plus critical patches on the same `major.minor` branch. The account email inside a signed key is never copied into Support Info.
- Flagship Web UI: Dark Obsidian default with a persisted Crisp Paper-Light toggle, `tabular-nums`, the original 4-pointed Sovereign Crown SVG emblem, and Ctrl+K quick jump.
- Interactive payroll run inspector, federal withholding / FICA / state-by-state (including Louisiana LaTAP) tax breakdown, and Form 941 quarter / Form 940 / W-2-W-3 summary previews.
- Replayable interactive onboarding tutorial with a persistent Replay Tutorial button.
- Local UI responses add `nosniff`, `DENY` framing, and `no-referrer` headers; non-GET/HEAD methods return 405. Still bound to 127.0.0.1 only, zero telemetry.

## 0.2.1 — 2026-12-27

- Release fix: the npm tarball contents test now accepts both the npm 11 array and the npm 12 object-keyed `npm pack --dry-run --json` output, so the OIDC publish workflow passes on `npm@latest`.

## 0.2.0 — 2026-12-27

- Clean Alpha release. Includes the License & Updates and EFTPS deposit panels in the local UI and the Wave 1-3 fresh-buyer fixes.

## 0.1.0 — 2026-12-25

- Initial release of `sovereign-payroll` (`spay`).
- Year-indexed 2024–2026 Federal (IRS Pub 15-T, FICA, Additional Medicare, FUTA) and 50-state + DC withholding & SUTA engine.
- W-2 employees (salary, hourly, overtime, supplemental, pre-tax 401k/HSA/Sec 125, post-tax, garnishments) and 1099-NEC contractors.
- Portal-ready filing packets: SSA `EFW2`, SUTA `ICESA` + CSV, `NACHA` ACH, Form 941/940/W-2/W-3/1099-NEC workpapers, and EFTPS / Louisiana LaTAP / LWC HiRE / 50-state Portal Entry Sheets.
- Remittance Tracker with PDF SHA-256 hashing, bank ACH matching, balanced `sovereign.gl-journal.v1` reconciliation, and period locking.
- Standalone CLI (`spay`), local-only Web UI (`127.0.0.1`), and `sovereign.module.v1` / `sovereign.payroll.v1` bolt-in contract.
