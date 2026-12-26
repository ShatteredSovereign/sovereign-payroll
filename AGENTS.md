# AGENTS.md

## Quality & Verification Bar

- Zero runtime dependencies (`dependencies: {}`).
- Strict TypeScript (`npm run typecheck`), ESLint with `--max-warnings 0` (`npm run lint`).
- Complexity <= 8, nesting <= 3, params <= 4, file LOC <= 280, function LOC <= 45.
- Coverage floors: >= 95% lines, >= 90% branches, >= 95% functions (`npm run test:coverage`).
- `sovereign-repo-standard pr-gate . --strict` must score 100/100 (0 warnings) and `sovereign-repo-guardrails` must report 0 findings.
- Run `npm run verify` before every commit or PR.
