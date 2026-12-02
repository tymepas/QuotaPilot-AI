# Testing strategy

One command runs everything and fails on any problem:

```powershell
npm run verify
```

Order: lint → type-check → unit tests → production build → integration tests (real Gateway) →
Playwright end-to-end → secret scan. The Gateway is started if needed and stopped again only if the run
started it. A summary is written to `logs/evidence/verify-summary.json`.

## Layers

| Layer | Tool | Location | Needs Gateway | What it proves |
|---|---|---|---|---|
| Unit | Vitest (`unit` project) | `services/fieldwork/tests/`, `web/tests/unit/` | No | The calculation engine, risk rules, dataset validation, service envelope and display formatting |
| Integration | Vitest (`integration` project) | `tests/integration/` | **Yes, the real one** | The Gateway serves the backend through the generated Graft client and native MCP, remotely, with identical results |
| End-to-end | Playwright + Microsoft Edge | `tests/e2e/` | **Yes, the real one** | The dashboard shows the backend's figures, navigates, handles loading and failure, and works on mobile |
| Static | ESLint, TypeScript, `next build` | whole repo | No | Code quality, types, a production build |
| Security | `scripts/scan-secrets.mjs` | trackable files, browser bundle, logs and reports | No | No secret value or secret-shaped text is exposed; `.env` is ignored |

Nothing in the integration or end-to-end layers is mocked. Tests that use no Gateway are called unit tests.

## Unit tests

- `calculations.test.js`: every pure function, including the edge cases the business rules name:
  zero and missing inputs, no division by zero, never-negative results, negative net change, deadline
  passed, pace window selection, projection flooring, freshness boundaries, each risk rule and its
  threshold boundary, rule ordering.
- `service.test.js`: the `FieldworkService` methods called in process: envelope shape, input validation
  and error codes, the eight scenarios' risk levels, deterministic fixture values, dataset validation
  failures, determinism across repeated calls, an injected clock, and that only read-only methods are exposed.
  It also checks the seed generator is reproducible and matches the committed seed file.
- `format.test.ts`: display formatting, including "—" for unknown.

## Integration tests (`tests/integration/gateway.test.ts`)

Global setup resets the data store to the seed and starts the Gateway if it is not running.

- Gateway `/status`; version and runtime read from the real log; the log contains no secret.
- MCP: `initialize`, session header, `tools/list` (six tools, descriptions and schemas), `tools/call`
  for every method, error envelope for an unknown project.
- Generated Graft: the default host is `inmemory`; after configuration the call executes in the
  Gateway process (pid equals the recorded Gateway pid, Node v22); every method returns a valid envelope.
- Consistency: Graft result = MCP result = direct calculation-engine result, for the portfolio, the list
  and each of the eight projects.
- Evidence is written to `logs/evidence/integration-evidence.json`.

## End-to-end tests (`playwright.config.ts`)

Playwright starts what it needs and waits for readiness:

| Server | Readiness check |
|---|---|
| Gateway (reused if already running) | `http://127.0.0.1:81/status` |
| Dashboard on port 3100 | `/api/health` returns 200, which requires a successful remote Graft call |
| Second dashboard on port 3101, pointed at a closed port | `/icon.svg` |

Global setup resets the data store. Projects: `desktop` (1440×900), `mobile` (Pixel 7 viewport),
`gateway-down`. Retries are 0. On failure a screenshot and a trace are kept in `test-results/`.
Reporters: terminal list and HTML (`playwright-report/index.html`).

| Required browser test | Where |
|---|---|
| 1. Application opens | `dashboard.spec.ts` "application opens…" |
| 2. Dashboard shows actual backend portfolio metrics | `dashboard.spec.ts` "portfolio metrics are the backend's figures" (values fetched over MCP inside the test) |
| 3. Project table shows the expected synthetic records | `dashboard.spec.ts` "project table lists…" (order and content) |
| 4. Selecting a project opens the right detail view | `project-detail.spec.ts` "selecting a project…" |
| 5. Displayed metrics match known fixture values | `dashboard.spec.ts`, `project-detail.spec.ts` (fixture-value tests) |
| 6. Loading and failure states | `states.spec.ts` (loading skeleton, checking → connected, health unreachable, not found), `gateway-down.spec.ts` (truthful error panel, no figures, `/api/health` 503) |
| 7. Mobile layout without horizontal overflow | `mobile.spec.ts` (three pages plus the open menu) |

Also covered: the delivery trend chart is drawn from real snapshots and the negative net change is
shown; stale data shows no projection; unreported LOI shows "Not reported"; quota cells; completed
project; the health endpoint leaks no secret.

Reference screenshots are saved on every run to `test-results/screenshots/`
(`desktop-command-centre`, `desktop-project-detail`, `desktop-gateway-unavailable`,
`mobile-command-centre`, `mobile-navigation`, `mobile-project-detail`).

## Rules

- Do not weaken an assertion, skip a test or add retries to get a green run. Fix the defect, or if the
  expectation was wrong, correct it and record why.
- Assertions use stable `data-testid` attributes and accessible roles, not styling.
- Fixture values in tests come from the deterministic seed; if the seed generator changes, the tests
  must change deliberately.
- No test calls a paid service. No test needs `OPENAI_API_KEY`.

## Known limitations

- **One expectation was corrected during Phase 0.** Two not-found tests first asserted HTTP 404. The
  project route streams behind a loading boundary, so Next.js sends 200 before the backend answers and
  marks the page `noindex`. The tests now assert the not-found state, the absence of project content
  and the `noindex` tag. The 200 status is recorded in `ARCHITECTURE.md`.
- **One flaky test was fixed during Phase 0.** The loading-state test holds the navigation request to
  observe the skeleton. The skeleton comes from Next.js's link prefetch, and the clicked row starts
  below the viewport, so the prefetch raced the click. The test now scrolls to the link and waits for
  its prefetch to settle before clicking. It then passed 8 of 8 repeats.
- Only Microsoft Edge (Chromium) is exercised. Firefox and WebKit are not.
- The backend JavaScript is not type-checked by `tsc`; it is covered by unit tests and ESLint.
- Compressed Playwright traces are not scanned for secrets (they are git-ignored and only kept on failure).
- No visual-regression, accessibility-audit, load or coverage-threshold tests yet.
- Integration and end-to-end runs reset the runtime data store to the seed. Acceptable while the store
  is read-only synthetic data; this must change before real data is ingested.
