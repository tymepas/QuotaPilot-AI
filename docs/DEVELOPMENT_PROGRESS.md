# Development progress

Last updated: 3 December 2026 (Phase 0 accepted and closed).

States used here, each a separate fact:

- **Planned**: agreed, not started.
- **Implemented**: code exists in the working tree.
- **Tested**: automated tests exist and passed in the last `npm run verify` on this machine.
- **Committed**: recorded in a Git commit.
- **Pushed**: on a remote.
- **Deployed**: running somewhere other than this machine.

Only claims with evidence are made. Where something was not done, it says so.

## Phase 0: working vertical slice (read-only, synthetic data)

**Status: Implemented, Tested and Committed (first local commit on `main`; run `git log` for the hash).
Not pushed: no remote exists. Not deployed.**

| Area | Implemented | Tested | Evidence |
|---|---|---|---|
| Repository, npm workspaces, root scripts | Yes | Yes | `npm run verify` exits 0 |
| Native GraftCode Gateway 1.5.1 hosting the backend, lifecycle scripts | Yes | Yes | `logs/gateway.log` (sanitised), `npm run gateway:status`, integration tests |
| Synthetic dataset: 8 projects, 52 snapshots, 8 scenarios, deterministic seed | Yes | Yes | `services/fieldwork/data/seed.json`; unit tests "is reproducible", "matches the committed seed file" |
| Deterministic calculation engine and provisional risk rules | Yes | Yes | `calculations.test.js`, `service.test.js` |
| Six read-only backend methods | Yes | Yes | Unit, integration and end-to-end tests |
| Generated Graft client used by the web server, proven to execute remotely | Yes | Yes | Integration test "executes remotely inside the Gateway, not in this process" |
| Native MCP discovery and invocation | Yes | Yes | Integration tests "native MCP"; `logs/evidence/integration-evidence.json` |
| Graft, MCP and calculation engine give identical results | Yes | Yes | Integration tests "consistency across invocation paths" |
| Command Centre dashboard | Yes | Yes | `tests/e2e/dashboard.spec.ts` |
| Project Monitoring list and detail, delivery trend chart | Yes | Yes | `tests/e2e/project-detail.spec.ts` |
| Loading, not-found and Gateway-unavailable states | Yes | Yes | `tests/e2e/states.spec.ts`, `gateway-down.spec.ts` |
| Mobile layout | Yes | Yes | `tests/e2e/mobile.spec.ts` |
| Secret-safe environment handling and secret scan | Yes | Yes | `npm run security:scan` |
| Documentation set | Yes | n/a | This folder, `README.md`, `CLAUDE.md` |

### Last verification run (3 December 2026, this machine)

`npm run verify` → **VERIFY PASSED**, exit code 0.

| Step | Result |
|---|---|
| Lint (ESLint 9, `eslint-config-next`) | Passed, 0 errors, 0 warnings |
| Type-check (TypeScript 6.0, web + tests) | Passed |
| Unit tests (Vitest) | **117 passed** in 3 files |
| Production build (`next build`, Next.js 16.5) | Passed |
| Integration tests against the real Gateway (Vitest) | **25 passed** in 1 file |
| End-to-end tests (Playwright, Microsoft Edge) | **25 passed**: desktop 19, mobile 3, Gateway-down 3 |
| Secret scan | Passed: no secret values or secret-shaped text; `.env` ignored and untracked |

No test is skipped and retries are 0. Reports: `playwright-report/index.html`,
`test-results/screenshots/`, `logs/evidence/verify-summary.json` (all git-ignored).

### Defects found and fixed during Phase 0

| Defect | Fix |
|---|---|
| Stale, soft-launch and closed projects showed a misleading "shortfall 0" projection | Backend returns no projection (`NOT_AVAILABLE` / `NOT_APPLICABLE`) |
| Required pace and projection used different time horizons | Both run from the reference time to the deadline |
| Project name column too narrow at desktop width; first fix pushed the freshness column off screen | Columns rebalanced; an end-to-end assertion now checks the table fits its container |
| Two tests expected HTTP 404 for an unknown project | Expectation was wrong for a streaming route; tests now assert the not-found state and `noindex` (see `TESTING_STRATEGY.md`) |
| Loading-state test was flaky (prefetch raced the click) | Test waits for the link prefetch to settle; 8 of 8 repeats passed |

### Not done in Phase 0 (deliberately)

- No remote exists. Nothing was pushed or deployed.
- No AI model call was made. `OPENAI_API_KEY` is not read by any code.
- No write operations: projects cannot be registered and snapshots cannot be ingested.
- Browser-direct Graft invocation was not attempted (server-side client chosen; see `ARCHITECTURE.md`).
- Gateway 1.5.2 was not tried; 1.5.1 was already on the machine.
- No authentication, no database, no real platform data.

## Later phases (Planned, nothing implemented)

The order is a recommendation, not a commitment.

| Phase | Scope |
|---|---|
| 1 | Write path: register a project for monitoring, ingest snapshots (manual entry and CSV), validation, audit of changes. Confirm the open business rules with the product owner first |
| 2 | Quota Intelligence and Survey Performance: multiple quota dimensions, incidence / LOI / drop-out trends |
| 3 | Vendor Intelligence: supplier-level delivery, quality and capacity |
| 4 | Recovery Engine: rule-based recovery options with explicit assumptions |
| 5 | AI Fieldwork Copilot over the existing MCP tools (mock mode first; paid model calls only with approval) |
| 6 | Communication and Action Centre; demo hardening and deployment decision |

## Open items for the product owner

1. Confirm or change the provisional business rules: 12 questions in [BUSINESS_RULES.md](BUSINESS_RULES.md).
2. Decide whether the GraftCode registry identifier in `.npmrc` and `package-lock.json` may be committed
   and published (see [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md)).
3. Decide whether and when a remote repository should be created.
4. Decide whether to move to Gateway 1.5.2 before the hackathon.
5. Ports 80 and 81 are the Gateway defaults; choose other ports if the demo machine needs them.
6. **Restrict the Gateway to this machine.** It listens on all interfaces and a Windows Firewall rule
   currently allows inbound connections to it (see "Network exposure" in
   [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md)). Changing a firewall rule is your decision.

## Findings from the Phase 0 closure review (3 December 2026)

| Finding | Consequence |
|---|---|
| `.npmrc` and `package-lock.json` contain no credentials; the registry serves the generated client anonymously, with or without a running Gateway | Kept in the repository. Confirm with GraftCode before publishing publicly |
| The Gateway listens on all interfaces and is allowed through the firewall on this machine | Earlier wording that it was local-only was wrong and has been corrected. Must be closed before any write method exists |
| No authentication or authorisation exists on the Graft or MCP surface | Phase 1 prerequisite |
| `QUOTAPILOT_CLOCK` and `QUOTAPILOT_DATA_FILE` are read from the Gateway's shell environment, not from `.env` | `.env.example` corrected. Phase 1 should make clock mode and data location explicit start-up settings |
| Integration and end-to-end runs overwrite the runtime data store with the seed | Safe only while the store is synthetic and read-only. Phase 1 must separate test data from operational data first |
| The lockfile entry for the generated client has no integrity hash | Bump the backend package version whenever the contract changes |
