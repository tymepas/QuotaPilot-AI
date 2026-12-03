# Development progress

Last updated: 4 December 2026 (Phase 1 merged into `main`; Phase 2 accepted subject to a targeted
recovery-engine review, corrected, verified, committed and pushed on
`feature/phase-2-analytics-recovery`; pull request 2 open, not merged).

States used here, each a separate fact:

- **Planned**: agreed, not started.
- **Implemented**: code exists in the working tree.
- **Tested**: automated tests exist and passed in the last `npm run verify` on this machine.
- **Blocked**: implemented, with tests written, but the tests could not be run. The reason is stated.
- **Committed**: recorded in a Git commit.
- **Pushed**: on a remote.
- **Merged**: part of `main`.
- **Deployed**: running somewhere other than this machine.

Only claims with evidence are made. Where something was not done or not run, it says so.

## Summary

| Phase | Status |
|---|---|
| 0: read-only vertical slice | Implemented, Tested, Committed (`910a401` on `main`), Pushed to the private repository's `main`. Not deployed |
| 1: fieldwork intelligence and guarded write path | Implemented, Tested, **Accepted** (3 December 2026), Committed (`ca3d58b`, then the verified tree `60a2d0b`), Pushed, and **Merged into `main`** through pull request 1 (merge commit `07f1fcd`; the merged tree is identical to the verified `60a2d0b` tree). Not deployed |
| 2: analytics and recovery engine | Implemented, Tested, **provisionally Accepted** (3 December 2026), Committed on `feature/phase-2-analytics-recovery` (branched from `07f1fcd`) as `feat: implement advanced fieldwork analytics and recovery simulation` and Pushed to that branch. **Not merged, not deployed.** See "Phase 2" below and [PHASE2_ANALYTICS.md](PHASE2_ANALYTICS.md) |
| 3 and 4 | Planned, nothing implemented |

**Overall Phase 1 status: COMPLETE and accepted, with two stated limits.** `npm run verify` ends
`VERIFY PASSED` (exit code 0) with every phase run: 1,006 unit tests, 81 integration tests against the
real Gateway and 68 Playwright tests, 1,155 in total, none skipped and no retries. (At acceptance,
before the preview binding fix and its tests, the same run counted 970, 81 and 62: 1,113.) The
commits contain exactly the implementation that run verified: no code or test file changed after it
began; only documentation was edited afterwards. The limits are not test failures:

1. Network isolation of the Gateway is verified as **firewall configuration** only. No probe from a
   second device has been performed.
2. The write path was verified on the isolated test Gateway with disposable test credentials. On the
   demo instance the product owner set up operator access on 3 December 2026 and the Gateway reports
   changes enabled, but the demo workspace is still at revision 0: no change has been saved there yet.
   The project never reads or handles the operator's access code.

## Phase 2: analytics and recovery engine (branch `feature/phase-2-analytics-recovery`)

**Status: COMPLETE and provisionally accepted on 3 December 2026; Committed and Pushed to the feature
branch; not merged, not deployed.** Starting point: `main` at `07f1fcd`, identical to the
verified Phase 1 tree `60a2d0b`; the working tree was clean. Definitions, formulas, constraints,
fixtures and contracts: [PHASE2_ANALYTICS.md](PHASE2_ANALYTICS.md).

| Area | Implemented | Tested | Evidence |
|---|---|---|---|
| Portfolio command centre: backend-applied filters, sorting and search; KPIs with reporting coverage; rule-based attention queue | Yes | Yes | `analytics.test.js`, `tests/integration/analytics.test.ts`, `tests/e2e/analytics.spec.ts` |
| Survey performance: traffic outcomes, incidence windows and definition breaks, LOI, intervals, local calendar days (DST), checkpoints, findings with hypotheses | Yes | Yes | `analytics.test.js`, `tzrules.test.js` (rules compared with ICU), `analytics.spec.ts` |
| Quota intelligence: cell pace and projection, hard/soft, matrix, joint feasibility, outstanding hard requirements, reopened cells | Yes | Yes | same |
| Vendor intelligence (project and portfolio), quality and replacement, explainable forecast | Yes | Yes | same |
| Recovery engine: strict scenario input, evidence tiers, capacity/timing/overlap/incrementality checks, cost by declared CPI basis, budget, approvals, candidates | Yes | Yes | `recovery.test.js` (28), `analytics.test.ts`, `tests/e2e/recovery.spec.ts` |
| Optional `cpiBasis` on allocations and commitments (CSV column `cpi_basis`) | Yes | Yes | `ingest.test.js`, `csv.test.js`, `model.test.js` |
| Acceptance corrections: commitment `capacityBasis` (confirmation and incrementality separate), `FEASIBLE_PENDING_BUDGET`, forecast `deliveryOutlook` with mandatory quota risk, verified date range for time zones | Yes | Yes | `recovery.test.js` ("capacity basis", "feasibility is never claimed"), `analytics.test.js`, `tzrules.test.js`, `recovery.spec.ts`, `analytics.spec.ts` |
| Targeted review (4 December 2026): overlapping quota commitments, overdue commitments, expired deadlines, explicit `outcome.conditions` | Yes | Yes | `recovery.test.js` ("targeted review" blocks), `analytics.test.js`, `recovery.spec.ts` |
| Contract `0.3.2` (0.3.0 added the methods): 8 read-only methods, 27 MCP tools, generated client synchronised | Yes | Yes | `gateway.test.ts`, `analytics.test.ts` (Graft == MCP == engine for every project) |
| Web: project tabs (overview + forecast, performance, quotas, vendors, quality and history, recovery), `/vendors`, `/recovery`, filterable `/projects` with phone cards | Yes | Yes | `analytics.spec.ts`, `recovery.spec.ts`, `mobile.spec.ts`, `gateway-down.spec.ts` |
| Simulation never changes data, consumes no grant, appends no audit event | Yes | Yes | `operations.test.js` (store byte-identical), `analytics.test.ts` (test store hash), `writes/changes.test.ts` (grant minted before simulations still saves after), `recovery.spec.ts` |

### Last verification run (3 December 2026, this machine)

`npm run verify` → **VERIFY PASSED**, exit code 0, every phase run, no test skipped, retries 0.

| Step | Result |
|---|---|
| Lint, type-check, production build | Passed |
| Unit tests | **1,113 passed** in 21 files (Phase 1: 1,006 in 18) |
| Integration, real test Gateway | **98 passed**: read-only 61, writes 32, persistence 5 (Phase 1: 81) |
| Playwright (Microsoft Edge) | **97 passed**: read-only 82 (desktop, mobile, Gateway-down), writes 13, persistence 2 (Phase 1: 68) |
| Total | **1,308 passed** (Phase 1: 1,155; Phase 2 commit `43602d5`: 1,299) |
| Secret scan | Passed |
| Demo workspace | Unchanged (fingerprint identical before and after) |

Screenshots: `test-results/screenshots/phase2-*.png` and `mobile-recovery-simulator.png`; reports
`playwright-report/`, `logs/evidence/verify-summary.json`, `logs/verify-phase2-review.log` (all
git-ignored). Two intermediate runs did not pass and were not reported as passing: after the
acceptance corrections, lint alone failed (three unused variables left by a refactor); after the
targeted review, one new Playwright test failed because it read the monitoring table before the
filtered page had rendered (a race in the test, fixed by waiting for the rendered rows; the same
pattern in the sort test was fixed too). Each time the complete verification was run again.

### Targeted review (4 December 2026)

| Finding | Correction |
|---|---|
| One vendor's confirmed commitments for cells of different (overlapping) quota groups, several commitments for one cell, or several project-level commitments were summed, as if distinct IDs meant distinct respondents | Capacity is additive only across vendors and across cells of one mutually exclusive group. Otherwise the confirmed figure counts the largest additive set and the conditional figure counts all, on a stated non-overlap assumption (`OVERLAP_UNCERTAIN`). When one vendor's confirmed capacity is needed in cells of two groups, joint quota coverage is conditional (`QUOTA_CAPACITY_OVERLAP`, condition `NON_OVERLAP_EVIDENCE`) |
| A commitment whose promised date had passed still counted as confirmed future delivery | `COMMITMENT_OVERDUE`: not counted, needs reconfirmation with a future date; distinct from `DELIVERY_AFTER_DEADLINE`; vendor timing `OVERDUE` |
| After an expired deadline a request without a date was still counted as future delivery | No further delivery is counted without a hypothetical extension (`NO_TIME_BEFORE_DEADLINE`); a request dated in the past is refused as future delivery (`DELIVERY_DATE_IN_PAST`) |
| A plan needing a hypothetical extension and an unconfirmed budget read as "feasible only if approved" | `outcome.conditions` lists every outstanding condition; QP-2602's extension plan shows CLIENT_APPROVAL **and** BUDGET_CONFIRMATION, labelled "Feasible only with client approval and budget confirmation" |

Contract raised to 0.3.2 and the client synchronised; the demo Gateway was restarted without resetting
its workspace (still revision 0).

### Defects found and fixed during Phase 2

| Defect | Fix |
|---|---|
| Two zones in the first time-zone table (America/Vancouver, America/Edmonton) disagree with the 2026 tz data from November 2026 | Removed; unsupported zones produce no day buckets. Caught by the ICU comparison test |
| Under full-suite load, a writer that created the store lock while another process deleted it got `STORE_UNAVAILABLE` (Windows "delete pending" `EPERM`) instead of waiting | `store.js` treats `EPERM`/`EACCES`/`EBUSY` on lock creation as contention until the deadline. Found by the Phase 1 four-process test |
| Phase 1 e2e test "a session cookie that was edited is not accepted": its "edited" signature replaced the last two characters with `AA`, which leaves about 1 signature in 256 unchanged, so the test could fail on a valid cookie | The edited signature is now guaranteed to differ, and the test asserts it. The session check itself was correct |
| Simulator form sent the prefilled budget currency without a budget, which the backend (correctly) refused | Currency is sent only with a budget |
| Loading a candidate after client-side navigation kept old uncontrolled field values | Form keyed on the query |
| A `<fieldset>`'s min-content width made the recovery page scroll sideways on phones | `min-width: 0` |
| Every recorded commitment was treated as additional to the baseline (found in the acceptance review) | `capacityBasis`; only confirmed incremental capacity enters the confirmed projection |
| A covered plan with no stated budget was labelled `FEASIBLE` (acceptance review) | `FEASIBLE_PENDING_BUDGET` |
| Time-zone rules applied to any year, unverified outside 2025-2028 (acceptance review) | Explicit `TimezoneRangeError`; no buckets outside the range. A `NaN` instant first raised a generic `RangeError` while building the message (found by the new test); fixed |
| Editing `package.json` with PowerShell 5.1 `Set-Content -Encoding utf8` added a byte-order mark; the Gateway refused to load the module | BOM removed; documented in GRAFTCODE_INTEGRATION.md |

### Interruption on 3 December 2026

A Playwright run was stopped part-way by the product owner. Afterwards an orphaned test Gateway
(ports 8090/8091, started by this project's runner) was stopped with
`node scripts/gateway.mjs stop --instance test`; no temporary test store, lock or web server was left,
and the demo workspace file had not been written. The interrupted run's failures were aborted tests;
the complete reruns above passed.

### Not done, and decisions for the product owner

- **Demo workspace refreshed** with the product owner's authorisation after checking it held only the
  unchanged Phase 1 seed (revision 0, no audit events, imports, reviews or used grants; every record
  from the seed). Backup `fieldwork.backup-2026-12-03T18-17-35-233Z.json`, byte-identical (SHA-256) to
  the replaced file. `.quotapilot/` (operator record, keys, session secret) unchanged by name, size and
  time. Verified through the generated Graft client on the restarted demo Gateway: service 0.3.1,
  changes enabled, revision 0, 8 projects, 52 snapshots, 112 quota observations, no audit events, and
  the Phase 2 fixtures and recovery scenarios present.
- No AI model call, no OpenAI dependency, `AI_MODE=mock`. No firewall or Gateway version change.
- Nothing committed, pushed or merged.

## Phase 3 hardening considerations (recorded, not implemented)

The Phase 3 AI access requirements approved at Phase 2 acceptance (explicit read-only tool
allowlist, mutation tools and security material outside the agent, recording through the trusted
application server, preservation of evidence and human decisions) are listed in section 12 of
[PHASE2_ANALYTICS.md](PHASE2_ANALYTICS.md). The security hardening items, raised by the product owner
for AI-proposed, human-approved recovery actions:

1. **Backend-atomic expected-revision enforcement** for approvals: the write method takes the expected
   revision and refuses inside the store's writer lock (today the web server checks, serialised by a
   queue in one process). A contract change.
2. **Execution-time validation of preview expiry**: an approval that waits before execution is
   re-checked when it executes, not only when the confirmation arrives.
3. **Persistent replay protection beyond one web process**: the used-token register and the change
   queue live in one web server process today.
4. **Binding approval to a unique workspace or store generation**, not only its revision: a store
   restored to an earlier revision makes an outstanding token for that revision look fresh.

## Phase 1: fieldwork intelligence (branch `feature/phase-1-fieldwork-intelligence`)

### The network gate

GraftCode Gateway 1.5.1 has no authentication and listens on all network interfaces (observed for the
demo instance: `:::80` and `0.0.0.0:81`). Phase 1 therefore enables the write surface only when
Windows Firewall verifiably blocks inbound access to this project's `gg.exe` on every profile, and a
grant verification key exists.

| When | State | Evidence |
|---|---|---|
| Before 3 December 2026 closure | No block rule, two inbound allow rules. Every instance started read-only and answered `WRITES_DISABLED` to every change, even one carrying a genuinely signed grant, through Graft and MCP | `logs/evidence/gate-closed-integration.json`, `gate-closed-e2e.json`, `gate-closed-verify-summary.json` |
| 3 December 2026, after the product owner created the rule | Rule `QuotaPilot-Gateway-Block-Inbound` is in the effective policy: enabled, inbound, Block, every profile, any protocol, port and remote address, program = this project's `gg.exe`, status OK. Firewall enabled on Domain, Private and Public. The two allow rules still exist and are overridden | `npm run network:check` exits 0; the rule was also read directly from the active policy store |

What "verified" means and does not mean:

- The check reads the **effective** policy (`-PolicyStore ActiveStore`: local rules merged with any
  Group Policy), so a rule that is stored but not enforced does not count. A rule the firewall could not
  apply is treated as absent.
- It fails closed. `tests/unit/network-gate.test.ts` gives the decision every absent or invalid
  configuration (no rule, only allow rules, disabled, another program, a copy of `gg.exe` in another
  folder, outbound, one or two profiles, one protocol, one port, restricted remote addresses, a rule that
  was not applied, the firewall off on a profile, unreadable or malformed state, another platform): each
  leaves isolation unverified. The launcher enables changes only when it is verified.
- It is verification of configuration on this machine. **It is not a connection test from another
  machine, and none has been performed.** `npm run network:check` prints the probe to run from a second
  device. A connection from this machine to its own LAN address is treated as local by Windows and
  proves nothing about the firewall.
- The project changed no firewall setting. The rule was created by the product owner; the rollback is
  `Remove-NetFirewallRule -Name "QuotaPilot-Gateway-Block-Inbound"`.
- The web servers are a separate question, with a real test: the dashboard binds `127.0.0.1` only, and
  Playwright proves that the test web servers on ports 3100 and 3101 accept a loopback connection and
  refuse one on each of the machine's own network addresses.

### What was built

| Area | Implemented | Tested | Evidence / note |
|---|---|---|---|
| Network exposure check (effective policy) and write gate (`scripts/lib/network.mjs`, `network-check.mjs`, `gateway.mjs`) | Yes | Yes | `tests/unit/network-gate.test.ts`; `npm run network:check`; integration tests "mutations are refused on a read-only instance" |
| Authorisation: Ed25519 single-use grants bound to operation and arguments, expiry, replay protection, deny by default (`src/auth.js`, `web/lib/server/grants.ts`) | Yes | Yes, against the real Gateway through Graft and MCP | `tests/integration/writes/authorisation.test.ts`; `auth.test.js`, `operations.test.js`, `tests/unit/web-authorisation.test.ts` |
| Separate read and write surfaces: `FieldworkService` (11 read + 3 preview) and `FieldworkOperations` (5 changes); 19 MCP tools | Yes | Yes | `tests/integration/gateway.test.ts` |
| Operator sign-in, session cookie, CSRF and same-origin check on every Server Action; access code chosen at a hidden prompt | Yes | Yes | `tests/e2e/access.spec.ts`, `tests/e2e/changes.spec.ts`, `tests/unit/web-authorisation.test.ts` |
| Runtime modes and clocks: demo (fixed), test (injected), operational (system); health names dataset, mode and clock without filesystem detail | Yes | Yes | `store.test.js`, `service.test.js`, `tests/integration/readonly-surface.test.ts` |
| Test-data isolation: own Gateway instance and ports, temporary marked store, unique run ID, disposable test credentials, reset fails closed, demo workspace fingerprinted before and after | Yes | Yes | `scripts/run-tests.mjs`; `logs/evidence/test-run-*.json` ("demoWorkspace.unchanged: true") |
| Data model v2: quota groups, snapshots with corrections, quota and vendor observations, allocations, commitments, soft launch reviews, imports, audit events with event types | Yes | Yes | `model.test.js`, `tests/unit/web-contract.test.ts` |
| Business rules: quality and pending review, replacement requirement, incidence policies A and B, freshness, over-delivery tolerance, quota reconciliation, soft launch findings, vendor capacity, per-project overrides, data availability, in-progress position | Yes | Yes | `calculations.test.js`, `rules.test.js`, `quality-incidence.test.js`, `risk.test.js`, `closure.test.js` |
| Strict input: unknown payload fields and CSV columns are refused by name | Yes | Yes, in process and through the real Gateway (Graft and MCP) | `closure.test.js`, `tests/integration/writes/changes.test.ts` |
| Persistence: file-backed store, atomic replace, lock, `.bak`, hash-chained audit trail, revision check | Yes | Yes, including across a real Gateway restart and with four concurrent writer processes | `store.test.js`, `closure.test.js`, `tests/integration/persistence/persistence.test.ts`, `tests/e2e/persistence.spec.ts` |
| Registration, snapshot recording and correction, soft launch review, stage change (`src/ingest.js`) | Yes | Yes, saved through the real Gateway and through the browser | `tests/integration/writes/changes.test.ts`, `tests/e2e/changes.spec.ts`, `ingest.test.js`, `operations.test.js` |
| CSV import: five templates, row-level errors, atomic, idempotent by content; a repeat is recorded as a replay of the original import | Yes | Yes, same coverage as the row above | `csv.test.js`, `ingest.test.js`, `operations.test.js`, `tests/integration/writes/changes.test.ts`, `tests/e2e/changes.spec.ts` |
| Web: registration form with quota group editor, snapshot form, CSV import, review and stage forms, preview / confirm flow, runtime bar, change history | Yes | Yes | `tests/e2e/change-previews.spec.ts`, `changes.spec.ts`, `access.spec.ts`, `mobile.spec.ts`, `project-detail.spec.ts` |
| Graft contract: backend package and generated client `0.2.1`; schemas in `web/lib/schemas.ts` | Yes | Yes | Integration test "logged a successful start..." fails if the installed client is not the backend's version; note below |
| Secret scan: secret values, secret shapes, prohibited paths, grant shape, local security material | Yes | Yes | `npm run security:scan` |
| Documentation set | Yes | n/a | This folder, `README.md`, `CLAUDE.md` |

Note on the generated client: the documentation that the Gateway publishes had changed since `0.2.0`
was generated (the first sentences of the five write methods, parameter and return descriptions), and
so had the behaviour behind the unchanged signatures (strict input, event types, in-progress fields).
The backend package was therefore raised to `0.2.1` and the client synchronised with
`npm run graft:sync`. A check of all 19 methods found the backend's JSDoc, the live MCP descriptions
and the generated client's own comments in agreement. No method signature changed.

### Last verification run (3 December 2026, this machine)

`npm run verify` → **VERIFY PASSED**, exit code 0. Every phase ran.

| Step | Result |
|---|---|
| Lint (ESLint 9, `eslint-config-next`) | Passed, 0 errors, 0 warnings |
| Type-check (TypeScript 6.0, web + tests) | Passed |
| Unit tests (Vitest) | **1,006 passed** in 18 files |
| Production build (`next build`, Next.js 16.5) | Passed |
| Integration tests against the real test Gateway, read-only phase | **45 passed** in 2 files |
| Integration tests, writes phase (changes enabled) | **31 passed** in 2 files |
| Integration tests, persistence phase (after a real Gateway restart, no reset) | **5 passed** in 1 file |
| End-to-end tests (Playwright, Microsoft Edge), read-only phase | **53 passed**: desktop 44, mobile 5, Gateway-down 4 |
| End-to-end tests, writes phase | **13 passed**: 7 saving changes, 6 on the preview binding |
| End-to-end tests, persistence phase (new Gateway and web server processes) | **2 passed** |
| Secret scan | Passed: no secret values, secret-shaped text or prohibited paths; `.env` ignored and untracked |
| Demo workspace untouched by the tests | Yes: fingerprint identical before and after both runs |

No test is skipped and retries are 0. Reports: `playwright-report/`, `test-results/screenshots/`
(reference screenshots, including the saved-change flows), `logs/evidence/verify-summary.json`,
`logs/evidence/test-run-integration.json`, `logs/evidence/test-run-e2e.json`,
`logs/evidence/integration-evidence.json` (all git-ignored).

What the write and persistence phases verified against the real Gateway:

| Requirement | Where |
|---|---|
| Authorised project registration, exactly once per grant | `changes.test.ts`, `changes.spec.ts` |
| Authorised snapshot recording and explicit correction (the corrected record is kept, superseded) | `changes.test.ts`, `changes.spec.ts` |
| Authorised CSV import; a file with one bad row saves nothing; a repeated file is a replay | `changes.test.ts`, `changes.spec.ts` |
| Missing, invented, forged (other key), over-long-lived, future-dated, wrong-audience and expired grants | `authorisation.test.ts` |
| Operation and payload mismatches (another operation, a changed payload, one extra character, another file or template) | `authorisation.test.ts` |
| Replay of a used grant, including after the Gateway restart | `changes.test.ts`, `persistence.test.ts` |
| Unauthorised direct mutations through the generated client and through MCP | `authorisation.test.ts`, and `readonly-surface.test.ts` on a read-only instance |
| Unknown fields refused through both paths | `changes.test.ts` |
| Atomic persistence: a refused change leaves revision, counts and audit trail unchanged | `authorisation.test.ts`, `changes.test.ts` |
| Concurrent writes: six registrations at once, alternating generated client and MCP, each with its own consecutive revision and audit event | `changes.test.ts`; four writer processes on one store in `closure.test.js` |
| Audit consistency: one attributed event per change, strict sequence, revision equal to event count, no grant or secret in the trail | `changes.test.ts`, `persistence.test.ts` |
| Persistence after a Gateway restart: same store, same figures on Graft and MCP, same trail, changes still work | `persistence.test.ts`, `persistence.spec.ts` |
| Browser sign-in, session and CSRF protections, on read-only and on write-enabled instances | `access.spec.ts`, `changes.spec.ts` |
| Test-store isolation | `readonly-surface.test.ts`, runner fingerprint check |
| A confirmation saves exactly what was previewed: changed, missing, invented, cross-session, replayed and stale confirmations save nothing | `changes.spec.ts` ("A confirmation is bound to its preview"); expiry in `tests/unit/web-preview-binding.test.ts` |

### Review finding fixed after acceptance: confirmations were not bound to their previews

An independent source review of the Phase 1 commit found that the confirm step trusted the browser
for what to save. `previewFlow` returned the previewed arguments to the page, and `confirmFlow`
took the arguments back from hidden form fields and signed a grant for whatever arrived. The backend
validated the data either way and every other check held (session, CSRF, grant, replay protection),
so this was not a way around authorisation. But "confirm saves exactly what was previewed" was
enforced by the page only: a signed-in operator's browser could confirm data that had never been
previewed.

| | |
|---|---|
| Fix | `web/lib/server/previews.ts`. A valid preview now returns a token made by the server (HMAC with the session secret) over the operation, the SHA-256 of the exact arguments, a tag of the operator session, the operator, the store's revision, mode and kind, and a ten-minute life. The confirm action verifies it before it signs anything |
| Refused, with nothing signed or sent to the backend | No token (`PREVIEW_REQUIRED`); a token this server did not issue, or an edited one (`PREVIEW_INVALID`); an expired one (`PREVIEW_EXPIRED`); one from another session or operator (`PREVIEW_OTHER_SESSION`); another operation or any difference in the arguments (`PREVIEW_MISMATCH`); a token already used (`PREVIEW_USED`); a store that changed since the preview (`PREVIEW_STALE`) |
| Store changes between preview and confirm | The token is bound to the store's revision. Any saved change in between requires a fresh preview. Checking the revision and saving run as one step in a queue, so no other change from this server can land in between |
| Replay | A token confirms once (a register in the web server process). After that, and after a server restart, the moved revision refuses it. Business idempotence and the backend's grant replay protection are unchanged |
| Scope | Registration, snapshots, corrections and CSV imports. The single-step soft launch review and stage change are unchanged, except that they take their turn in the same queue |
| Keys | The token uses the session secret; the grant uses the Ed25519 signing key, and only after the token is verified. Both stay on the server. No backend method, signature or contract changed |
| Tests | 36 unit tests with an explicit clock (`tests/unit/web-preview-binding.test.ts`) and 6 browser tests on the write-enabled test instance that change the hidden confirmation fields and prove nothing is saved (`tests/e2e/changes.spec.ts`). On the first run the replay was refused as "data changed" rather than "already used"; the checks were reordered so a replay is named as one |
| Limits | The register and the queue are in one web server process. The store binding is the revision, so an unrelated saved change also requires a fresh preview, and a store restored to an earlier revision makes an outstanding token for that revision look fresh until it expires. Expiry is tested with an explicit clock, not by waiting in a browser. See "Limits of this design" in [ARCHITECTURE.md](ARCHITECTURE.md) |

### Findings closed on 3 December 2026

| Finding | What was done |
|---|---|
| A. A missing technical-failure count was taken as zero when deriving respondents in progress | `calculations.inProgressPosition`: the exact figure exists only when every outcome count was reported; otherwise it is `null`, with an explicitly labelled upper bound and the unreported counts named. A reported zero stays zero. Regression tests for both cases |
| B. Unknown fields in a JSON payload were silently dropped | Refused with `UNKNOWN_FIELD` in registrations (including quota groups and cells), snapshots and corrections (including quota and vendor entries), soft launch reviews and stage changes. The message names the field and suggests the accepted one. Unknown CSV columns were already refused. Documented optional fields are unchanged |
| C. A repeated CSV import wrote an audit event that looked like an import and named no project | Every audit event has a type. `CHANGE`: data changed. `REPLAY`: an identical request was recognised and nothing changed. A repeated file creates no record and no second import record; its `REPLAY` event carries the same import ID, the projects of the original import and a pointer to it. The answer is the same on every further attempt |
| D. Local audit trail | Kept as designed. The documentation now states that it is not externally anchored and cannot detect an administrator rewriting the whole local store |

### Defects found and fixed during Phase 1

| Defect | Fix |
|---|---|
| MCP published only the first JSDoc sentence, so write tools did not state that they need a grant | Requirement moved into the first sentence of each write method |
| Inside the Gateway every IANA time zone was rejected: its embedded Node runtime has no `Intl` zone data | Zones are validated against a fixed list (`src/timezones.js`) |
| Dates that do not exist (30 February, 31 November) were accepted and rolled forward | `parseTimestamp` round-trips the value and refuses them |
| A store whose newest audit events had been removed was still served | `revision` must equal the number of audit events |
| A vendor commitment for a vendor not allocated to the project was accepted, counted in capacity and listed under no vendor | Refused with `VENDOR_NOT_ALLOCATED` |
| A refused change still reported the rows that were acceptable on their own as "created" | A refused change counts nothing |
| A re-sent, unchanged snapshot wrote an audit event that named no project | The event names the project and is typed `REPLAY` |
| A stage change could be dated before the current stage began, or a completion before later snapshots | Refused (`OUT_OF_ORDER`, `BEFORE_LATEST_OBSERVATION`); a full launch after the deadline is accepted with a warning |
| `buildSeed()` shared objects between calls | Returns a deep copy |
| A verification key followed by other characters was accepted | The key text must be exactly one base64 key |
| The message for a damaged store promised a `.bak` copy that may not exist | Wording corrected |
| The not-found page was generated at build time and showed the workspace bar as it was during the build | The bar is rendered per request |
| The test runner left its temporary folder behind when the Gateway failed to start | Cleaned up on that path too |
| The firewall check read the locally stored rules, not the effective policy | Reads the active policy store; the decision is a pure, unit-tested function |
| Two write-phase TESTS were wrong on their first real run (an assertion matched the word "true" in the envelope's own metadata; a review was recorded after the project had left soft launch) | Tests corrected without weakening: the refusal is still checked not to echo the grant, and the phase still ends with a change whose grant is replayed after the restart |
| An integration test hard-coded the backend version | It reads the version and also fails when the installed generated client is a different version |

### Demo workspace and operator access

- **Demo workspace.** The file left by Phase 0 was inspected before anything was changed: schema
  version 1, flagged synthetic, 8 projects and 52 snapshots, and identical to the Phase 0 seed committed
  in `910a401`. It held no operator-entered data (Phase 0 had no way to enter any). With the product
  owner's authorisation it was backed up and reset with `npm run demo:reset -- --confirm`. The backup
  (`fieldwork.backup-<timestamp>.json` beside it, git-ignored) is byte-identical to the old file. The
  workspace is now schema version 2, dataset `quotapilot-synthetic-phase1`, revision 0. Through the
  generated Graft client on the demo Gateway it reports 7 active projects, total target 5,300, net valid
  3,025 and 4 projects needing attention, and the dashboard shows the same.
- **Operator access was set up by the product owner** on 3 December 2026 with
  `npm run operator:set-code`, in their own terminal. The code is chosen at a hidden prompt, is never
  displayed, never written in clear and never passed on a command line; only its salted hash is
  stored. The project checked the result by file name only (operator record, session secret and key
  pair present; no clear-text access code file) and never reads the code. The demo Gateway then
  reported `changesEnabled: true`, with the demo workspace at revision 0.
- The automated tests never use that material. Each run creates its own disposable credentials in a
  temporary folder and deletes them.

### Known limitations and things deliberately not done

- **No independent network probe.** Isolation is verified as firewall configuration on this machine.
- **The write path has not been exercised on the demo instance**, only on the isolated test instance.
  The demo instance reports changes enabled, and nothing has been saved there yet.
- The audit trail is a hash-chained file inside the local store. It detects edits, deletions and
  reordering made outside the application, and a revision that does not match the number of events. It
  is not externally anchored: someone with administrator or file access can rewrite the whole store,
  trail and revision together, and nothing here can detect that. No external audit service is used.
- One operator role and one operator account. No per-project permissions.
- Reads are open to anything that can reach the Gateway. Only changes need a grant.
- Playwright traces kept after a failed test contain the access code that the test typed. That code
  belongs to the run's temporary security folder, which is deleted when the run ends.
- A soft launch review and a stage change are single-step forms with no preview method.
- The preview binding's used-token register and change queue live in the one web server process, and
  its store binding is the revision (see the review finding above).
- A CSV import cannot correct stored observations; only an explicit manual correction can.
- No AI model call was made. `OPENAI_API_KEY` is not read by any code. `AI_MODE=mock`.
- No firewall or other system security setting was changed by the project. Phase 1 was committed and
  pushed to its feature branch only: nothing was merged into `main`, force-pushed or deployed, and the
  repository stays private. Phase 2 was not started.

## Phase 0: working vertical slice (read-only, synthetic data)

**Status: Implemented, Tested, Committed and Pushed** (commit `910a401` on `main`, pushed to `main` of
the existing private repository on 3 December 2026 after the repository's identity, visibility and
secret hygiene were checked). Not deployed. The Phase 0 record is kept unchanged below; where Phase 1
replaced something, the Phase 1 section above is current.

| Area | Implemented | Tested | Evidence |
|---|---|---|---|
| Repository, npm workspaces, root scripts | Yes | Yes | `npm run verify` |
| Native GraftCode Gateway 1.5.1 hosting the backend, lifecycle scripts | Yes | Yes | `logs/gateway.log` (sanitised), `npm run gateway:status`, integration tests |
| Synthetic dataset: 8 projects, 52 snapshots, 8 scenarios, deterministic seed | Yes | Yes | `services/fieldwork/data/seed.json`; unit tests |
| Deterministic calculation engine and provisional risk rules | Yes | Yes | `calculations.test.js`, `service.test.js` |
| Six read-only backend methods (now part of the 14 in `FieldworkService`) | Yes | Yes | Unit, integration and end-to-end tests |
| Generated Graft client used by the web server, proven to execute remotely | Yes | Yes | Integration test "executes remotely inside the Gateway, not in this process" |
| Native MCP discovery and invocation | Yes | Yes | Integration tests "native MCP"; `logs/evidence/integration-evidence.json` |
| Graft, MCP and calculation engine give identical results | Yes | Yes | Integration tests "consistency across invocation paths" |
| Command Centre dashboard | Yes | Yes | `tests/e2e/dashboard.spec.ts` |
| Project Monitoring list and detail, delivery trend chart | Yes | Yes | `tests/e2e/project-detail.spec.ts` |
| Loading, not-found and Gateway-unavailable states | Yes | Yes | `tests/e2e/states.spec.ts`, `gateway-down.spec.ts` |
| Mobile layout | Yes | Yes | `tests/e2e/mobile.spec.ts` |
| Secret-safe environment handling and secret scan | Yes | Yes | `npm run security:scan` |

Phase 0's last verification (117 unit, 25 integration, 25 end-to-end tests, all passing) is superseded
by the Phase 1 run above. Every Phase 0 fixture figure is still asserted unchanged.

### Defects found and fixed during Phase 0

| Defect | Fix |
|---|---|
| Stale, soft-launch and closed projects showed a misleading "shortfall 0" projection | Backend returns no projection (`NOT_AVAILABLE` / `NOT_APPLICABLE`) |
| Required pace and projection used different time horizons | Both run from the reference time to the deadline |
| Project name column too narrow at desktop width; first fix pushed the freshness column off screen | Columns rebalanced; an end-to-end assertion now checks the table fits its container |
| Two tests expected HTTP 404 for an unknown project | Expectation was wrong for a streaming route; tests now assert the not-found state and `noindex` (see `TESTING_STRATEGY.md`) |
| Loading-state test was flaky (prefetch raced the click) | Test waits for the link prefetch to settle; 8 of 8 repeats passed |

### Findings from the Phase 0 closure review, and what Phase 1 did about them

| Finding | Outcome in Phase 1 |
|---|---|
| The Gateway listens on all interfaces and is allowed through the firewall on this machine | It still listens on all interfaces. An inbound block rule for this project's `gg.exe` now overrides the allow rules; this is checked in the effective policy on every Gateway start, and changes stay off whenever it is not verified |
| No authentication or authorisation exists on the Graft or MCP surface | Reads are still open to anything that can reach the Gateway. Changes need a signed grant and a signed-in operator |
| Clock and data location were implicit shell settings | Runtime mode is explicit; the launcher passes mode, store and clock to the backend; `QUOTAPILOT_CLOCK` is gone |
| Integration and end-to-end runs overwrote the runtime data store | Tests use an isolated test store and their own Gateway instance; the demo workspace is fingerprinted before and after |
| `.npmrc` and `package-lock.json` contain no credentials; the registry serves the generated client anonymously | Unchanged. Confirm with GraftCode before publishing publicly |
| The lockfile entry for the generated client has no integrity hash | Unchanged. The backend package version is raised whenever the published contract changes (`0.2.0`, then `0.2.1`), and an integration test fails if the installed client is another version |

## Remaining roadmap (as planned before Phase 2; Phase 2 is now implemented, see above)

Revised by the product owner on 3 December 2026. No work on these phases has started.

| Phase | Scope |
|---|---|
| 2 | Advanced dashboard, survey performance trends, quota intelligence, vendor analytics, delivery risk forecasting and deterministic recovery simulation |
| 3 | AI Fieldwork Copilot using the OpenAI Agents SDK and the native GraftCode MCP tools: grounded recommendations, communication drafts, human-approved recovery actions and operational tracking |
| 4 | Final UI refinement, automated regression testing, security review, documentation, demonstration and hackathon submission readiness |

Phase 2 is built to the approved business decisions in [BUSINESS_RULES.md](BUSINESS_RULES.md): trends
are compared only across compatible metric definitions, overlapping quota groups are never aggregated
and joint feasibility is never inferred from marginal counts, calendar-day buckets follow the project's
time zone with daylight-saving transitions handled and missing days never shown as zero, and vendor
capacity enters recovery scenarios only as explicitly recorded capacity with stated assumptions. No
paid model call is made without the product owner's approval.

## Decisions taken at Phase 1 acceptance (3 December 2026)

- The eighteen business policies are approved, four of them with explicit clarifications. They are
  recorded in "Business decisions" in [BUSINESS_RULES.md](BUSINESS_RULES.md) and remain configurable
  product policies, not universal industry standards.
- Gateway 1.5.1 is retained.
- The local audit trail and its documented limitation are accepted.
- The security and authorisation architecture and the test-data isolation are retained.
- The repository stays private. Windows Firewall settings are not changed by the project. No paid model
  call is made. The product owner's operator access code is never requested, read, displayed or logged.

## Open items for the product owner

1. Pull request 1 was merged on 3 December 2026 (`07f1fcd`). Review the Phase 2 working tree on
   `feature/phase-2-analytics-recovery`; nothing of Phase 2 is committed yet.
2. Try a first change on the demo instance (register a project, record a snapshot): changes are
   enabled there and nothing has been saved yet. `npm run demo:reset -- --confirm` restores the seed.
3. If you want isolation proven rather than configured, run the probe that `npm run network:check`
   prints from a second device on the same network while the Gateway is running.
4. Decide whether the GraftCode registry identifier in `.npmrc` and `package-lock.json` may be published
   beyond the private repository (see [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md)).
5. Ports 80 and 81 are the Gateway defaults; choose other ports if the demo machine needs them.
