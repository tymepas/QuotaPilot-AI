# Testing strategy

One command runs everything:

```powershell
npm run verify
```

Order: lint → type-check → unit tests → production build → integration tests (real Gateway) →
Playwright end-to-end (`--skip-build`) → secret scan. The integration and end-to-end steps run through
`scripts/run-tests.mjs`, which starts its own isolated **test** Gateway on a throw-away store. `verify`
no longer starts, stops or touches the demo Gateway or the demo workspace.

| Outcome | Exit code | Meaning |
|---|---|---|
| `VERIFY PASSED` | 0 | Every step passed, including the write and persistence phases |
| `VERIFY PARTIAL` | 2 | Nothing failed, but the write and persistence phases were **blocked** because the Gateway's network isolation is not verified |
| `VERIFY FAILED` | 1 | At least one step failed (a step skipped because the build failed counts as failed) |

A summary is written to `logs/evidence/verify-summary.json`, with the phase results of both runner steps.

**State on this machine (3 December 2026):** the firewall block rule that the write gate needs
exists and is verified in the effective policy, so no phase is blocked here any more and the write
and persistence phases run against the real test Gateway. `VERIFY PARTIAL` remains the outcome on
any machine where network isolation is not verified. The outcome of the latest full run is recorded
in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) and in `logs/evidence/verify-summary.json`; it
is not repeated here. See "What is and is not covered on this machine today".

## Layers

| Layer | Tool | Location | Needs Gateway | What it proves |
|---|---|---|---|---|
| Unit | Vitest (`unit` project) | `services/fieldwork/tests/`, `web/tests/unit/`, `tests/unit/` | No | Calculations, rules, the data model and its strict input checks, CSV parsing, ingestion, the store and its audit chain, several writer processes on one store, grant verification, both backend classes called in process, display formatting, the network gate's decision, and that the web app's schemas and grant signer agree with the backend |
| Integration | Vitest (`integration`, `integration-writes`, `integration-persistence` projects) | `tests/integration/` | **Yes, the real one** (isolated test instance) | The Gateway serves both classes through the generated Graft client and native MCP, remotely, with identical results; previews save nothing; changes are refused without a valid grant; authorised changes are saved and survive a restart |
| End-to-end | Playwright + Microsoft Edge | `tests/e2e/` | **Yes, the real one** (isolated test instance) | The dashboard shows the backend's figures, handles loading and failure, works on mobile, enforces operator sign-in and request checks, previews changes, saves them and shows them after a restart |
| Static | ESLint, TypeScript, `next build` | whole repo | No | Code quality, types, a production build |
| Security | `scripts/scan-secrets.mjs` | trackable files, browser bundle, logs and reports | No | No secret value or secret-shaped text is exposed; no security material, key file, `.env` file or runtime data store is tracked |

Phase 2 added: unit tests for the analytics, the recovery engine and the time-zone rules (the rules are compared with full ICU data); the backend-to-web contract test parses every analytical output and every candidate simulation; integration tests (`tests/integration/analytics.test.ts`, and a writes-phase test in `writes/changes.test.ts`) prove Graft == MCP == engine for every project and that analysis and simulation change nothing, consume no grant and append no audit event; Playwright specs `analytics.spec.ts` and `recovery.spec.ts` check the backend's values in the views and drive the simulator form; the mobile and Gateway-down specs cover the new pages.

Phase 4 added (see [HACKATHON_READINESS.md](HACKATHON_READINESS.md), sections 2 and 9):

- **Unit.** `tests/unit/copilot-live-readiness.test.ts`: the live provider (the SDK's Responses model
  and the OpenAI client) driven over a fake HTTP transport; a failed request (HTTP 500, 429, 503) is
  sent exactly once, and the exact request body is checked, with nothing reaching OpenAI.
  `services/fieldwork/tests/recovery.test.js`: the distinct-respondent assumption is stated for
  capacity from more than one vendor, and only then. Evaluation E11 checks the plain-language summary.
- **End to end.** `tests/e2e/demo-rehearsal.spec.ts` (Playwright project `demo-rehearsal`, first in
  the writes phase, on the freshly reset store): the demonstration script scene by scene, compared with
  the backend, recording nothing; screenshots `demo-01` to `demo-08`. `copilot-actions` now depends on
  it, so it still starts from an unchanged store.

Phase 3 added (details and counts in [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md), sections 14 and 16):

- **Unit.** `services/fieldwork/tests/actions.test.js`: store generation, the proposal preview, and
  every approval check (stale revision, expiry at execution, replay, another store generation, exact
  proposal and operator binding) through the public mutation, so they run under the writer lock as in
  production; the internal lifecycle; the tracking reads. `tests/unit/copilot-boundary.test.ts`: the
  tool allowlist against the backend's real public surface, the invocation guard, execution modes
  (including that mock mode makes no HTTP request at all), limits, the review token, and the whole
  chain from investigation to recorded action in process. `tests/unit/copilot-evals.test.ts`: the
  28-case **deterministic evaluation suite**. These run the real engine (OpenAI Agents SDK runner,
  guard, validation) against the real backend classes in process, through
  `tests/support/copilot-harness.ts`; "adversarial" cases use a scripted stand-in for a misbehaving
  model. No Gateway is involved, so they are unit tests and are called that.
- **Integration (real Gateway).** `tests/integration/copilot.test.ts` (read-only phase): the Agents
  SDK's MCP client discovers the Gateway's 32 tools and offers 10; a native tool call returns what
  the generated client returns; mock investigations are built on evidence that really came back over
  MCP and change nothing; the guard refuses mutation tools on the real transport.
  `tests/integration/actions/` (project `integration-actions`, first in the writes phase, on the
  freshly reset store): recording an approved action through the generated client, the refusals
  through Graft and MCP, and three concurrent confirmations of one approval recording exactly one
  action. `persistence.test.ts` gained two tests: actions and their audit events after a Gateway
  restart, and an approval used before the restart refused by the new process.
- **End-to-end.** `copilot.spec.ts` (desktop, read-only): entry points, portfolio and project
  investigations with values compared against the backend, tool activity, the evidence explorer,
  drafts (edit and copy, read back from the clipboard), the demonstration scenarios, an injected
  question. `copilot-actions.spec.ts` (project `copilot-actions`, first in the writes phase; the
  `changes` project depends on it so the two never write at once): sign-in, review, reject without
  any change, confirm, the recorded action and its audit history, tracking and status updates, and
  edited, expired and stale confirmations. The mobile, Gateway-down and persistence specs each
  gained one test.
- **Not run by any of this:** the optional, paid live-model evaluation (`npm run eval:live`,
  project `live-eval`). Its global setup refuses to run unless `scripts/live-eval.mjs` activated it
  after checking the product owner's explicit settings. It has been run once, for L01 only, with
  the product owner's approval (4 December 2026): rejected by validation; see "Live evaluation L01"
  in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md). It records each validation problem's
  location and message since then.
- **Authoritative output contract** (`tests/unit/copilot-output-contract.test.ts`, after the second
  L01 run): the provider-facing option asks only for reference, stance and reasoning; the
  application's option equals the simulation's own result; conditions and approvals stay separate;
  every earlier rejection (fabricated, non-simulation, failed and cross-project references;
  unconditional, contradictory and unsupported explanations; contradicting proposals) still holds;
  mock and scripted responses share one shape; the live evaluation record (`tests/live/eval-record.ts`)
  is checked on a mock run. The live harness has been run twice for L01 (both rejected).
- **Simulation-reference contract** (`tests/unit/copilot-live-readiness.test.ts`, after L01): the
  instructions and the provider-facing output type say that `simulationRef` is the `"invocation"`
  value; the tool result carries it; following the rule is accepted, an evidence ref or candidate ID
  is rejected as `SIMULATION_NOT_FOUND` naming the value given.

- **Added by the finalisation review.** `tests/unit/copilot-live-readiness.test.ts` captures the
  request the Agents SDK would hand to a provider (tools, output type, settings, input) with a model
  substitute and checks it; no provider exists in the test. `tests/unit/dependency-surface.test.ts`
  keeps the `tar` override, its unreachability and the SDK's compatibility under test.
  `tests/support/tracing-probe.mjs` is run as a child process with `NODE_ENV=production`, because
  inside the test environment the SDK disables tracing by itself and a test there would prove
  nothing.

**Mock mode is forced, not assumed.** The test runner sets `AI_MODE=mock` and an empty
`OPENAI_API_KEY`, `OPENAI_MODEL` and `AI_LIVE_CONFIRM` for every phase, whatever the shell or `.env`
says. The vitest unit and integration projects set the same values in `vitest.config.mts`, and
`npm run verify` sets them for its test steps, so a direct `npx vitest run` is covered too. A unit
test asserts the environment it runs in. Only the `live-eval` project is exempt, and it refuses to
start unless `scripts/live-eval.mjs` activated it.

Nothing in the integration or end-to-end layers is mocked. A test that uses no Gateway is a unit
test and is called one, including the two files in `tests/unit/` that exercise the whole write path
in process (`web-contract.test.ts`, `web-authorisation.test.ts`) and the Phase 3 files above.

## Unit tests

`npm run test:unit`: **1,006 tests in 18 files, all passing** (3 December 2026). No Gateway, no
network. Every test that needs a store creates its own throw-away store in the OS temp folder
(`services/fieldwork/tests/helpers/harness.js`) and removes it afterwards. None points at
`services/fieldwork/data`.

| File | What it proves |
|---|---|
| `calculations.test.js` | Every pure function and the edge cases the business rules name: zero and missing inputs, no division by zero, never-negative results, negative net change, deadline passed, pace window selection, projection flooring, freshness boundaries |
| `quality-incidence.test.js` | Incidence by Policy A and Policy B, conversion as a separate measure, quality position, over-delivery, quota group views, vendor metrics, commitment summaries, unknown inputs staying unknown |
| `risk.test.js` | Risk classification: minimum volumes, evidence on every reason, rule ordering, stale and missing data, soft launch, over-delivery, per-project overrides, soft launch findings |
| `rules.test.js` | The provisional thresholds, their units, override bounds and override validation |
| `model.test.js` | Schema version 2: field parsing, normalisation of every record type, quota groups, whole-store validation, time zone validation against the fixed list |
| `csv.test.js` | The strict parser, the five templates, header validation, limits, safe CSV output |
| `ingest.test.js` | Registration, snapshots, quota and vendor observations, the history policy (unchanged, conflict, correction, out-of-order), every CSV import type, soft launch review, stage update |
| `store.test.js` | Runtime modes, store resolution, load and validation, atomic commit, the lock, the audit hash chain, `resetTestStore`, and that `tools/reset-data.js` fails closed |
| `auth.test.js` | Grant creation and verification: accepted grants and every refusal code (`WRITES_DISABLED`, `GRANT_REQUIRED`, `GRANT_INVALID`, `GRANT_EXPIRED`, `GRANT_MISMATCH`, `GRANT_REPLAYED`), and that a refusal contains nothing secret |
| `operations.test.js` | `FieldworkService` and `FieldworkOperations` called in process: the public surface, who made a change, the audit trail, preview and commit agreeing, clock modes, an operational workspace, test-data isolation, that registration only starts monitoring |
| `service.test.js` | The read methods in process: envelope shape, input validation and error codes, the eight scenarios' risk levels, deterministic fixture values, dataset validation failures, an injected clock |
| `regressions.test.js` | Defects found and fixed during Phase 1, kept as tests |
| `closure.test.js` | The closure pass. In-progress respondents: exact only when every outcome count was reported, otherwise an upper bound with the missing counts named, and a reported zero is a real zero. Unknown fields: refused with `UNKNOWN_FIELD` in a registration, its quota groups and cells, a snapshot, a correction, its quota and vendor lists, a soft launch review and a stage change; every documented field is still accepted; the echoed name is made safe and at most ten are listed. Concurrency: four separate writer **processes** each register six projects on one store (24 changes): none lost, none applied twice, one unbroken audit chain, no lock or temporary file left behind |
| `web/tests/unit/format.test.ts` | Display formatting, including "—" for unknown |
| `tests/unit/web-contract.test.ts` | The web app's Zod schemas (`web/lib/schemas.ts`) accept every read, preview, saved result and validation detail the backend returns, before and after a full set of changes that includes a no-op, a correction and a repeated import |
| `tests/unit/web-authorisation.test.ts` | A grant signed by the web app's signer (`web/lib/server/grants.ts`) is accepted by the backend's verifier (`src/auth.js`) for exactly that operation and data, and saves a change attributed to the operator; the security material and access code checks, including an access code the operator chose: stored only as a salted hash, no clear-text file, long and varied enough, and a refusal that never repeats it |
| `tests/unit/web-preview-binding.test.ts` | Preview binding (`web/lib/server/previews.ts`), with throw-away secrets and an explicit clock: a token is accepted only for the previewed operation, arguments, session and operator; no token, an invented or edited one, one made with another secret, one claiming a longer life, an expired one, one from another session, one for another operation and any difference in the payload or CSV file are each refused with their own code; a changed store requires a fresh preview; a preview confirms once; changes run one at a time. 36 tests. Expiry is tested here because a browser test cannot wait ten minutes |
| `tests/unit/network-gate.test.ts` | 25 tests of `evaluateIsolation()` in `scripts/lib/network.mjs`, on firewall state supplied by the test. Isolation is verified only by an enabled, unrestricted inbound block rule for this project's `gg.exe` on every profile. Every absent or invalid configuration leaves it unverified: no rule, only allow rules, a disabled rule, another program, a copy of `gg.exe` in another folder, an outbound rule, allow in place of block, one or two profiles, one protocol, one port, restricted remote addresses, a rule the firewall could not apply, the firewall off on a profile, a missing profile, unreadable state, malformed data, a platform other than Windows, an unknown executable path. No firewall is read or changed |

`web-contract` and `web-authorisation` exist because some response shapes and the signer-verifier
pairing are otherwise proved only by the Gateway-level write tests, which run only behind the network
gate. They run the backend classes **in this process**. All of these are unit tests and must not be
reported as integration tests.

## The isolated test runner (`scripts/run-tests.mjs`)

`npm run test:integration` and `npm run test:e2e` both call
`node scripts/run-tests.mjs <integration|e2e> [--skip-build]`. One run:

1. For `e2e` without `--skip-build`: builds the web app. If the build fails, no browser test runs.
2. Takes a fingerprint (file names and content hashes) of the demo workspace, `services/fieldwork/data`,
   and reads the network isolation state with `checkIsolation()`.
3. Stops a test Gateway left by an earlier run, if there is one (verified by pid, path and start time).
4. Creates a unique run ID and a temporary folder in the OS temp directory holding the
   `.quotapilot-test-store` marker, a test store built from the synthetic seed with the dataset ID
   `quotapilot-test-<run ID>`, and its own throw-away security material (operator `test-operator`,
   session secret, grant key pair).
5. Runs the phases below against the isolated **test** Gateway (ports 8090 / 8091, name
   `quotapilot-ai-test`, runtime mode `test`, clock injected as 2026-12-03T09:00:00Z).
6. Always: stops the test Gateway, removes the temporary folder, compares the demo workspace
   fingerprint with step 2 and fails the run if it changed.
7. Writes `logs/evidence/test-run-<kind>.json`: outcome, each phase with its status and duration,
   the network isolation result, whether the demo workspace was unchanged and whether the temporary
   store was removed.

| Phase | Gateway | Runs when | Vitest project | Playwright projects |
|---|---|---|---|---|
| `read-only` | Started with `--read-only`: changes off | Always | `integration` | `desktop`, `mobile`, `gateway-down` |
| `writes` | Store reset, started with changes on | Only if `checkIsolation()` verifies network isolation, the read-only phase passed, and the Gateway reports changes enabled | `integration-writes` | `changes` |
| `persistence` | Stopped and started again on the same store, **no reset** | Only if the `writes` phase passed | `integration-persistence` | `persistence` |

When isolation is not verified, `writes` and `persistence` are reported as **BLOCKED** with the
reason. They are never skipped silently and the gate is never bypassed. When an earlier phase fails,
the phases that depend on it are reported as **SKIPPED** with the reason, and the run fails. On this
machine isolation is verified since 3 December 2026, so no phase is blocked here.

| Exit code | Meaning |
|---|---|
| 0 | Every phase ran and passed |
| 1 | A failure (a failed phase, a run that could not complete, a test Gateway that could not be stopped, or a changed demo workspace) |
| 2 | Everything that could run passed, but the gated phases were BLOCKED |

## Integration tests (`tests/integration/`)

The global setup starts and resets nothing. It refuses to run unless the runner's environment is
present and the test Gateway answers `/status`, so these tests cannot be pointed at the demo
workspace by running Vitest directly.

**Read-only phase** (`gateway.test.ts`, `readonly-surface.test.ts`): 45 tests in 2 files.

- Gateway `/status`; version, Gateway name and module version read from the real test log; the log
  contains no secret.
- MCP: `initialize`, session header, `tools/list` returns exactly the 19 public methods of both
  classes, descriptions and schemas derived from the JSDoc, every write tool's description states the
  grant requirement and its parameters are the business arguments followed by `grant`, `tools/call`,
  the error envelope for an unknown project, a tool that does not exist.
- Generated Graft: the default host is `inmemory`; both classes are generated with exactly the
  backend's methods; the call executes in the Gateway process (pid equals the recorded test Gateway
  pid, Node v22); every read method returns a valid envelope.
- Consistency: Graft result = MCP result = direct calculation-engine result, for the portfolio, the
  list and each of the eight projects (performance, details, snapshots, vendors).
- Test isolation: the answering store is this run's dataset, in mode `test`, on the injected clock;
  health discloses no file system detail; the demo workspace fingerprint is unchanged.
- Previews: valid and invalid registration, time zones accepted by name inside the Gateway's own
  runtime, snapshot and CSV previews with row-level problems. Each leaves the store counters unchanged.
- Refusal: every write method answers `WRITES_DISABLED` through the generated client and through MCP,
  with no grant, an invented grant, a caller's own "approved" and a genuinely signed grant. A payload
  that claims its own actor or approval changes nothing. No refusal echoes a grant.
- Evidence is written to `logs/evidence/integration-evidence.json`.

**Writes phase** (`writes/authorisation.test.ts`, `writes/changes.test.ts`): 31 tests in 2 files
(19 and 12).

- Refusals on a write-enabled instance, each leaving the store unchanged: no grant and invented or
  caller-asserted grants (all five methods, through the generated client and through MCP), a grant
  signed with another key, an expired grant, an over-long lifetime, a grant dated in the future,
  another audience, a grant for another operation, a grant for other data (also a formatting-only
  difference, another CSV file, another template), and a valid grant with invalid data, which saves
  nothing and does not consume the grant.
- The actor comes from the grant only.
- Authorised changes: registration, once per grant (the same grant again is `GRANT_REPLAYED` through
  both paths); the project on every read path; a snapshot through MCP carrying the operator's grant;
  the same snapshot again as a `REPLAY` that changes nothing; a correction; a CSV import as one
  batch, and the same file again, through the generated client and through MCP, as `REPLAY` events
  of that import; a file with one bad row saving nothing; the soft launch decision and the stage
  change.
- Strict input: a payload with unknown fields is refused through both paths with `UNKNOWN_FIELD`
  and the suggested field, and saves nothing.
- Concurrency: six registrations at once, alternating between the generated client and MCP. Each
  gets its own consecutive revision and its own audit event; none is lost or applied twice.
- Audit consistency: one attributed event per saved change, newest first in strict sequence, no
  grant or secret in the trail, the event count equal to the revision. The store validates its hash
  chain on every read, so every read in this phase checks it.

**Persistence phase** (`persistence/persistence.test.ts`): 5 tests in 1 file. The runner stops the
Gateway and starts it again on the same store, without a reset. A new Gateway process serves the same
store; every saved change and its calculated figures are still there; the audit chain still
validates; a grant used before the restart is still refused; authorised changes keep working.

## End-to-end tests (`playwright.config.ts`)

The runner starts the test Gateway. Playwright starts the web app from the production build and waits
for readiness:

| Server | Readiness check |
|---|---|
| Dashboard on port 3100, pointed at the test Gateway and the run's security folder | `/api/health` returns 200, which requires a successful remote Graft call |
| Second dashboard on port 3101, pointed at a closed port (read-only phase only) | `/icon.svg` |

The global setup refuses to run outside the runner. Retries are 0. Two workers; the `changes` and
`persistence` projects run their tests in order in one worker. On failure a screenshot and a trace
are kept in `test-results/<phase>/`. Reporters: terminal list and HTML
(`playwright-report/<phase>/index.html`).

| Project | Phase | Spec files | Tests (counted from the spec files) |
|---|---|---|---|
| `desktop` (1440×900) | read-only | `dashboard`, `project-detail`, `states`, `access`, `change-previews` | 44 (6, 11, 8, 11, 8) |
| `mobile` (Pixel 7 viewport) | read-only | `mobile` | 5 |
| `gateway-down` | read-only | `gateway-down` | 4 |
| `changes` | writes | `changes` | 13 |
| `persistence` | persistence | `persistence` | 2 |

| Required browser test | Where |
|---|---|
| 1. Application opens | `dashboard.spec.ts` "application opens…" |
| 2. Dashboard shows actual backend portfolio metrics | `dashboard.spec.ts` "portfolio metrics are the backend's figures" (values fetched over MCP inside the test) |
| 3. Project table shows the expected synthetic records | `dashboard.spec.ts` "project table lists…" (order and content) |
| 4. Selecting a project opens the right detail view | `project-detail.spec.ts` "selecting a project…" |
| 5. Displayed metrics match known fixture values | `dashboard.spec.ts`, `project-detail.spec.ts` (fixture-value tests) |
| 6. Loading and failure states | `states.spec.ts` (loading skeleton, checking → connected, health unreachable, not found), `gateway-down.spec.ts` (truthful error panel, no figures, `/api/health` 503) |
| 7. Mobile layout without horizontal overflow | `mobile.spec.ts` (Command Centre, navigation menu, project detail, quota groups and vendors, sign-in and the registration form) |
| 8. Operator access | `access.spec.ts`: reading needs no sign-in; the three change pages redirect to sign-in; a wrong code is refused; the cookie is HttpOnly and SameSite=Strict; an edited cookie, a changed CSRF token and an ended session are refused before anything reaches the backend; the sign-in destination cannot leave the site |
| 9. Change previews on a read-only instance | `change-previews.spec.ts`: registration (valid, invalid, quota groups), snapshot, CSV import, and the decision forms; previews show the backend's figures and nothing can be saved |
| 10. Saving changes | `changes.spec.ts`: register, record a snapshot, correct it, import a CSV file twice (the second time is shown in the change history as "Repeat: nothing changed"), record a soft launch decision and a stage change, a changed token still stops a save |
| 11. Persistence | `persistence.spec.ts`: what was saved is still shown after the Gateway and the web server restart |
| 12. Web server binding | `states.spec.ts` (port 3100) and `gateway-down.spec.ts` (port 3101): a connection to `127.0.0.1` succeeds and a connection to each of the machine's own non-loopback IPv4 addresses is refused. This tests the binding of the web server, not a firewall |
| 13. A confirmation saves exactly what was previewed | `changes.spec.ts`, "A confirmation is bound to its preview", on the write-enabled instance. The hidden fields of the confirm form are changed in the browser and each attempt is checked to save nothing (revision, counts and audit trail unchanged): another figure, another project, one added character, a correction turned into something else, another registration, another CSV file or template (`PREVIEW_MISMATCH`); no token (`PREVIEW_REQUIRED`); an invented or edited token (`PREVIEW_INVALID`); the token of an earlier session after signing out and in again (`PREVIEW_OTHER_SESSION`); a token that already confirmed a change (`PREVIEW_USED`); a preview made before another change was saved in a second tab (`PREVIEW_STALE`, then a fresh preview confirms). The untouched preview with its own token saves once |

Also covered in the read-only phase: the delivery trend chart is drawn from real snapshots and the
negative net change is shown; stale data shows no projection; unreported LOI shows "Not reported";
quota groups, marginal and interlocked shown separately; vendor figures; times in UTC and in the
project's zone; completed project; the runtime bar shows the test workspace and clock; the health
endpoint leaks no secret.

Reference screenshots are saved to `test-results/screenshots/`, which the runner empties at the start
of each end-to-end run. The read-only phase writes, among others, `desktop-command-centre`,
`desktop-project-detail`, `desktop-quota-groups`, `desktop-gateway-unavailable`,
`desktop-register-project`, `desktop-registration-preview-read-only`,
`desktop-snapshot-preview-read-only`, `desktop-import-preview-read-only`, `mobile-command-centre`,
`mobile-navigation`, `mobile-project-detail`.

## Isolation guarantees

- **Unit tests** use throw-away stores and throw-away security material in the OS temp folder.
- **Integration and end-to-end tests** refuse to start outside the runner (their global setups check
  for the runner's environment).
- **The test Gateway** refuses to start unless `QUOTAPILOT_DATA_FILE` names a store in a folder that
  carries the `.quotapilot-test-store` marker. It has its own ports, pid file and log. The demo
  Gateway on ports 80 / 81 is never started, stopped or used.
- **The backend** in test mode refuses to write to an unmarked store (`STORE_NOT_PERMITTED`).
  `resetTestStore` refuses anything but a marked test store (`RESET_NOT_PERMITTED`).
  `tools/reset-data.js` never resets the operational store and resets the demo workspace only with
  `--demo --confirm`, which no test passes.
- **Each run has its own dataset ID.** Tests assert that the store that answered is this run's, in
  mode `test`, on the injected clock, so a test that reached another store would fail.
- **Security material is per run.** The web app under test and the test Gateway use the run's
  temporary folder. The real `.quotapilot/` folder is not read by the tests.
- **The demo workspace is fingerprinted** before and after every run, and again inside the read-only
  phase. A change fails the run.
- **Clean-up is guarded.** The temporary folder is removed only if it is a marked folder under the OS
  temp directory.
- **The write phases never run on an exposed Gateway.** They run only when network isolation is
  verified, and the launcher makes the same check before it enables changes.
- Operational data is never a test target.

## What is and is not covered on this machine today

Checked 3 December 2026. The product owner created the firewall block rule on that day and the check
verifies it in the effective policy, so the write gate is open for the isolated test instance (see
"Network exposure of the Gateway" in [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md)). The
`writes` and `persistence` phases, which had been blocked until then, ran against a real Gateway.

| Suite | Result on 3 December 2026 |
|---|---|
| Unit (`npm run test:unit`) | **1,006 tests in 18 files pass.** This includes the write path exercised in process, the network gate's decision, four writer processes on one store and the preview binding rules |
| Integration, `read-only` phase | **45 tests in 2 files pass** against the real test Gateway started with `--read-only` |
| Integration, `writes` phase (`tests/integration/writes/*.test.ts`) | **31 tests in 2 files pass** against the real test Gateway with changes enabled |
| Integration, `persistence` phase (`tests/integration/persistence/*.test.ts`) | **5 tests in 1 file pass**, after a real Gateway restart on the same store without a reset |
| Playwright, `read-only` phase (`desktop`, `mobile`, `gateway-down`) | **53 pass** (desktop 44, mobile 5, Gateway-down 4) |
| Playwright, `changes` (`tests/e2e/changes.spec.ts`) | **13 pass**: 7 saving changes, 6 proving that a confirmation is bound to its preview |
| Playwright, `persistence` (`tests/e2e/persistence.spec.ts`) | **2 pass** |

These are the results of `npm run test:unit`, `npm run test:integration` (runner outcome PASSED,
exit 0) and `npm run test:e2e` (runner outcome PASSED, exit 0). The outcome of the latest
`npm run verify` is recorded in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) and in
`logs/evidence/verify-summary.json`, with the phase results of both runner steps. A later run
overwrites `logs/evidence/test-run-<kind>.json` and `verify-summary.json`, so read those files for
the current state rather than this table.

What the write phases now cover against the real Gateway:

- authorised registration, snapshot, correction, CSV import, soft launch review and stage change;
- missing, invented, forged (wrong key), over-long-lived, future-dated, wrong-audience and expired
  grants; a grant for another operation or for other data;
- replay of a used grant, also after a restart;
- unauthorised direct mutations through the generated Graft client and through MCP;
- all-or-nothing CSV import;
- refusal of unknown fields through both paths;
- six concurrent registrations, alternating between the generated client and MCP, each with its own
  consecutive revision and audit event;
- audit consistency: the revision equals the audit event count, and the chain is validated on every
  read;
- persistence after a Gateway restart;
- in the browser: sign-in, the session and the CSRF protections, from sign-in to a saved change;
- test-store isolation: the demo workspace fingerprint is identical before and after.

Evidence that the gate fails closed:

- Before the rule existed, every instance started read-only and refused even a genuinely signed
  grant with `WRITES_DISABLED`, through the generated client and through MCP, and the gated phases
  were reported as BLOCKED. The evidence of those runs is kept in
  `logs/evidence/gate-closed-integration.json`, `gate-closed-e2e.json` and
  `gate-closed-verify-summary.json` (git-ignored).
- `tests/unit/network-gate.test.ts` gives the decision function every absent or invalid
  configuration; each leaves isolation unverified.
- Every run's `read-only` phase still starts the test Gateway with `--read-only` and proves that all
  five mutations are refused.

What is still not covered:

- **No independent probe from a second device has been performed.** Isolation from the local network
  is verified as configuration only. A connection from this machine to its own network address
  proves nothing about the firewall.
- The write path was exercised on the isolated test instance only. The demo instance reports changes
  enabled since the product owner set up operator access on 3 December 2026, but it has accepted no
  change (its workspace is at revision 0) and the automated tests never write to it.

## Rules

- Do not weaken an assertion, skip a test or add retries to get a green run. Retries stay at 0. Fix
  the defect, or if the expectation was wrong, correct it and record why.
- No arbitrary sleeps. Wait for a condition (a readiness endpoint, a visible element, a settled
  request).
- A test that uses no Gateway is never called an integration test, whatever it covers.
- Tests never touch the demo workspace or operational data. They run on the isolated test store or
  on throw-away stores.
- A blocked phase is reported as blocked. It is not skipped silently, not bypassed, and not counted
  as passed.
- Assertions use stable `data-testid` attributes and accessible roles, not styling.
- Fixture values in tests come from the deterministic seed; if the seed generator changes, the tests
  must change deliberately.
- No test calls a paid service. No test needs `OPENAI_API_KEY`, and the runner clears it. The only
  thing that can call a model is the optional live evaluation, which is not a test of `verify` and
  runs only on the product owner's explicit activation.
- A deterministic or scripted model substitute is never described as a language model, and its
  results are never reported as live-model quality.

## Security scan (`npm run security:scan`)

- Scans every file Git tracks or would track for the real secret values from `.env` and for
  secret-shaped text (JWT-shaped tokens, OpenAI-style keys, private key blocks, signed operation
  grants, npm registry credentials, secrets behind `NEXT_PUBLIC_`, secrets assigned in source).
- Scans the browser bundle (`web/.next/static`) and local evidence (`logs/`, `playwright-report/`,
  `test-results/`) for the real secret values.
- When the security folder (`.quotapilot/`) exists, it also searches all of the above for this
  installation's session secret, grant signing key and operator access code, by value.
- Fails if `.quotapilot/`, a key file, the access code file, the session secret file, an `.env` file
  other than `.env.example`, or a runtime data store under `services/fieldwork/data` (anything but
  `seed.json`) is tracked, if `.env` is not ignored, or if `.npmrc` carries credentials.
- Reports file, line and rule only. A matched value is never printed.

## Known limitations

- **Preview expiry is not waited for in a browser.** The ten-minute limit is tested with an explicit
  clock in `tests/unit/web-preview-binding.test.ts`. The browser tests cover every other refusal
  through the real stack.
- **Replay after a web server restart is tested as a rule, not end to end.** While the server runs, a
  used preview token is refused by its register (`PREVIEW_USED`, tested in the browser). After a
  restart the register is empty and the moved store revision refuses it instead (`PREVIEW_STALE`);
  that pairing is asserted in the unit tests.
- **Two defects in the tests, not in the product, were found on the first real run of the write
  phases (3 December 2026) and fixed without weakening an assertion.** First, the check that a
  refusal does not echo the grant used the invented grant `true`, and that word also occurs in the
  envelope's own metadata (`"synthetic":true`). The test now checks the error object for every
  invented grant, and the whole envelope only for grants long enough to be distinctive. Second, the
  last write test tried to record a soft launch review after an earlier test had moved that project
  to full launch. It now records a snapshot.
- **The network gate verifies configuration, not reachability.** A connection attempt from a second
  device has not been performed. The web server binding tests connect from this machine to its own
  addresses; they test the binding of the web server and prove nothing about the firewall.
- **The write path has been tested on the isolated test instance only.** The demo instance has not
  accepted a change yet, and the automated tests never write to it.
- **Playwright traces kept on failure contain the typed test access code.** It is the throw-away
  code of the run's temporary security folder, which is deleted at the end of the run, and it is
  useless afterwards. It is never the real installation's code.
- Compressed Playwright traces (`*.zip`) are not scanned for secrets (they are git-ignored and only
  kept on failure).
- The secret scan can search for the operator access code only while
  `.quotapilot/operator-access-code.txt` exists. Once the operator deletes that file, as instructed,
  only its salted hash remains and the code can no longer be searched for by value. A code chosen
  with `npm run operator:set-code` is never written to that file, so it is never searched for by value.
- The `changes` browser tests run in order and build on each other, and the persistence suites
  depend on the state the `writes` phase leaves. A failure early in `writes` therefore stops the rest.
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
- No visual-regression, accessibility-audit, load or coverage-threshold tests yet.
- Resolved in Phase 1: integration and end-to-end runs used to reset the runtime data store to the
  seed. They now run on a temporary store of their own and never reset the demo workspace.
