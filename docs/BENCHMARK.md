# Benchmarks — sovereign-payroll

Reproducible end-to-end payroll calculation, GL accrual journal, Form 941 workpaper, SSA EFW2, and NACHA ACH batch generation across all 51 jurisdictions (50 states + DC).

- **Runtime:** Node.js v24.24.0
- **Command:** `npm run build && npm run benchmark`
- **Summary:** 1,000 employees processed end-to-end in **9.87 ms** (101,317 ops/sec, 0 crashes).

| Employees | Elapsed | Throughput (employees/sec) |
| ---: | ---: | ---: |
| 100 | 5.88 ms | 17,007 |
| 500 | 9.31 ms | 53,706 |
| 1,000 | 9.87 ms | 101,317 |
