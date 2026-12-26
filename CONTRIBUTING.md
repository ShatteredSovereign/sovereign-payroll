# Contributing

1. Fork the repository and create a feature branch.
2. Run `npm install` and `npm run verify` (typecheck, lint, test:coverage, build, smoke).
3. Ensure `sovereign-repo-standard pr-gate . --strict` passes with 100/100 (0 warnings) and `sovereign-repo-guardrails` reports 0 findings.
4. Open a pull request describing the change and tests added.
