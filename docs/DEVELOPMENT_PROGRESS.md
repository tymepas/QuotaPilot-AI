# Development progress

Last updated: 5 December 2026 (Phases 0 to 4 merged into `main`; the simulation-reference fix merged
through pull request 5, merge commit `f593301`; the authoritative simulation output contract merged
through pull request 6, merge commit `601d0cd`. Of three authorised live evaluations of L01 the first
two were rejected by validation and the third was COMPLETED and VALIDATED. Final demo usability
refinements merged through pull request 7, merge commit `3e2d31f`; demo workspace refreshed and a
manual walkthrough completed).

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
| 2: analytics and recovery engine | Implemented, Tested, **Accepted**, Committed (`43602d5`, then the targeted-review fix `752995d`), Pushed, and **Merged into `main`** on 4 December 2026 through pull request 2 (merge commit `3fcfe52`; the merged tree is identical to the verified `752995d` tree). Not deployed. See "Phase 2" below and [PHASE2_ANALYTICS.md](PHASE2_ANALYTICS.md) |
| 3: AI Fieldwork Copilot and human-approved recovery actions | Implemented, Tested, **Accepted**, Committed (`5c9156e`), Pushed, and **Merged into `main`** on 4 December 2026 through pull request 3 (merge commit `53f983c`; the merged tree `c95cbff` is identical to the verified `5c9156e` tree). Not deployed. Mock mode only: no model call has been made and live-model quality is unverified. See "Phase 3" below and [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md) |
| 4: hackathon readiness | Implemented, Tested, **Accepted for local mock-mode hackathon readiness** (4 December 2026), Committed (`bdd5953`), Pushed, and **Merged into `main`** on 4 December 2026 through pull request 4 (merge commit `1f08096`; the merged tree `2780538` is identical to the verified `bdd5953` tree). Not deployed. Live-model readiness not established: both authorised live runs of L01 were rejected by validation (see "Live evaluation L01" below). See "Phase 4" below and [HACKATHON_READINESS.md](HACKATHON_READINESS.md) |
| Fix: live simulation reference | Implemented, Tested, Committed (`12aa447`), Pushed, and **Merged into `main`** on 4 December 2026 through pull request 5 (merge commit `f593301`; the merged tree `742e39e` is identical to the verified `12aa447` tree). Not deployed. See "Live evaluation L01" below |
| Authoritative simulation output contract | Implemented, Tested, Committed (`ab77839`), Pushed, and **Merged into `main`** on 5 December 2026 through pull request 6 (merge commit `601d0cd`). Not deployed. The third L01 live run after it was VALIDATED. See "Authoritative simulation output" and "L01 run 3" below |
| Final demo usability | Implemented, Tested, Committed (`e16a243`), Pushed, and **Merged into `main`** on 5 December 2026 through pull request 7 (merge commit `3e2d31f`; the merged tree is identical to the verified `e16a243` tree). Not deployed. See "Final demo usability" below |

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

## Final demo usability (merged through pull request 7, merge commit `3e2d31f`, 5 December 2026)

A tightly scoped refinement for the hackathon presentation, from `main` at `601d0cd` (clean, equal to
`origin/main`). No business calculation, model-facing contract, allowlist, guard, validation, grant
or approval boundary changed; no paid model call was made; `AI_MODE=mock`.

| ID | Change | Status |
|---|---|---|
| IMP-01 | **Demo reference time 5 December 2026 05:00 UTC.** `tools/build-seed.js` builds the same story at any whole-minute reference time by moving every synthetic timestamp by one offset (`buildSeed({ referenceTime })`, `buildDemoSeed()`); the committed `data/demo-seed.json` is the demo workspace's fallback and what `npm run demo:reset -- --confirm [--reference-time=…]` writes. The fixture `data/seed.json` (3 December 09:00 UTC) is unchanged and still used by every test and test store. Operational mode still uses the system clock. The seed holds no audit event, approval or grant, so nothing genuine is rewritten | Done; the demo workspace itself is **not** refreshed (needs approval, procedure in HACKATHON_READINESS.md section 5) |
| IMP-02 | "Demo reference time: 5 Dec 2026, 05:00 UTC" (from the backend's clock), with one sentence that it is a fixed time for reproducible demonstrations and not the current time; "Test reference time" and "Live system clock" for the other modes | Done |
| IMP-03 | Operator sign-in explained beside the link and on the sign-in page: read-only monitoring and investigations need no sign-in; changes need an authenticated person; the AI cannot change operational data. Authentication unchanged | Done |
| IMP-04 | Risk badges with reasons open a keyboard- and touch-accessible explanation (native `<details>`): overall level, each rule with observed value and threshold, and mandatory quota cells assessed separately (QP-2604: Watch overall, 55+ Critical, 49 short). List badges stay plain, with an explicit "Why …?" link. Keyboard focus and Enter were checked by hand in headless Edge (dev and production builds); inside the parallel Playwright suite the browser did not report focus on the summary reliably, so the automated test opens it by pointer and asserts the native, focusable `<summary>` semantics | Done |
| IMP-05 | Findings lead with a plain-language title (`web/lib/findings.ts`); the code stays under "Technical details"; severity, message and evidence unchanged | Done |
| IMP-06 | Quota cells named from the project's own definitions ("Age band 55+", identifier as secondary text) in vendor intelligence, the vendor panel and the recovery simulator; an unresolved cell says so | Done |
| IMP-07 | Diagnosis: the clipped vendor PDF was a **print** issue (on screen the tables scroll inside their own area; no page-level overflow). Print CSS prints wide tables across the page with wrapping and hides navigation | Done |
| IMP-08 | Per-vendor allocation fulfilment bars from the backend's figures (OpinionGrid 508 / 700, 72.6%; Respondia 339 / 500, 67.8%); stated as not a ranking or score | Done |
| IMP-09 | Recovery Actions empty state: "Start a recovery investigation" opens the copilot with the project when filtered (nothing runs until the operator submits); wording no longer implies that external decisions can be recorded here | Done |
| IMP-10/11 | Candidate cards and simulation results show **total sample shortfall** and **mandatory quota gaps** (cell by cell, never summed across groups) and a plain overall line, from the backend's own fields; the joint-feasibility caveat is shown | Done |
| IMP-12 | Plain-language candidate summaries and a "Terms used here" list; the backend's method text (including "greedy heuristic") kept under "How this option is worked out" | Done |
| IMP-13 | The backend already accepted `deliverBy` on a hypothetical request and the form mapping already sent it, but the form had no field: a "Delivery by (UTC)" field is now shown, with the timing explanation. No contract change | Done |

**Demo seed equivalence (before and after, checked on isolated stores).** Every read and analysis
method for all 8 projects and all 14 candidate simulations gives identical results on the demo seed
and on the fixture, apart from timestamps moved by 44 hours and local calendar labels
(`services/fieldwork/tests/demo-seed.test.js`). Invariants on both: 7 active projects, target 5,300,
net valid 3,025, outstanding 2,275, 4 need attention, 6 fresh and 1 stale, QP-2602 baseline shortfall
231 (candidates INFEASIBLE, INFEASIBLE, INFEASIBLE, FEASIBLE_IF_APPROVED), QP-2604 55+ projected 49
short (candidates INFEASIBLE, then three FEASIBLE_PENDING_BUDGET), lowest known cost INR 6,860.
One stated difference: because 44 hours is not a whole number of days, **calendar-day reporting** in
local time regroups for two projects (QP-2605 shows no empty trailing day; QP-2607's three soft-launch
snapshots fall 2 + 1 instead of 1 + 2 across its two local days). A whole-day or 46-hour offset (for
example `--reference-time=2026-12-05T07:00:00Z`) gives no difference at all.

**Verification (5 December 2026, this machine).** `npm run verify` **PASSED, exit code 0**, every
phase run: lint, typecheck, 1,262 unit tests, build, 125 integration tests against the real Gateway
(read-only, writes, persistence), 138 Playwright tests (112 read-only, 23 writes, 3 persistence),
security scan: **1,525 tests**, none skipped, no retries. Demo workspace fingerprint unchanged by the
run. `npm audit`: 0 vulnerabilities; no dependency changed. `git diff --check` clean. One earlier
verify run on the same branch FAILED (reported, not hidden): a pre-existing unit test that loads the
Agents SDK timed out at 5 s while the first version of the new equivalence test ran in parallel (that
test was rewritten to call the backend's pure functions, 6 s to under 1 s), and the keyboard-focus
assertion described under IMP-04. Screenshots: `test-results/screenshots/final-*.png`. The secret
scan's data-path rule now also allows exactly `services/fieldwork/data/demo-seed.json`.

**Reported test totals (local, not CI):** 1,262 unit + 125 integration (real Gateway) + 138 Playwright
= **1,525 passed**.

### Merge, demo refresh and manual walkthrough (5 December 2026)

- **Merge.** Pull request 7 merged with a standard merge commit, conditional on the expected head
  `e16a243` (merge commit `3e2d31f`). The merged tree is identical to the verified `e16a243` tree, so
  the full suite was not rerun. The branch is kept.
- **Demo refresh (authorised by the product owner, run once).** Before it, the workspace held only
  synthetic seed data: revision 0, no operator-created record, no recovery action, no import, no
  audit event. Two byte-identical backups of the previous file were kept (the reset tool's own
  timestamped backup and a separate pre-refresh copy, both git-ignored). `npm run demo:reset --
  --confirm` ran once; the running Gateway was not restarted (it reads the store on every call).
  Checked through the Gateway's native MCP endpoint and the dashboard: reference time 5 December
  2026 05:00 UTC, 32 tools, 7 active projects, 5,300 / 3,025 / 2,275, 4 needing attention, 6 fresh
  and 1 stale, QP-2602 shortfall 231, QP-2604 55+ projected 49 short, targeted cost INR 6,860, no
  recorded action. One mock investigation of QP-2602 made 10 real native MCP calls and recorded
  nothing.
- **Manual walkthrough (product owner).** Eight modules reviewed: Command Centre, Project
  Monitoring (with risk explanations), Vendor Intelligence, Recovery Simulator, AI Fieldwork Copilot
  (mock mode, ten genuine native MCP invocations), Recovery Actions, Register Project and Import Data.
  - A copilot-proposed internal action, **RA-0001**, was reviewed and recorded by the signed-in
    operator and then set to **In progress**; the workspace shows **two audit events** for it
    (revision 2). RA-0001 is an internal follow-up record: client and commercial approvals remain
    pending and the project's actual deadline did not change.
  - A project registration was **previewed** successfully; nothing was saved by the preview.
  - A CSV import referencing an **unregistered project was rejected** by the backend, as designed.
  - **Not executed manually:** saving a new project registration and a successful CSV import. Both
    paths are covered by the automated write-phase tests, not by this walkthrough.

## Authoritative simulation output (merged through pull request 6, merge commit `601d0cd`)

**Status: Implemented, Tested, committed (`ab77839`) and merged through pull request 6 (merge commit
`601d0cd`). When this section was written it was uncommitted and no paid model call had been made;
`AI_MODE=mock`. L01 run 3 below was made after it.** Started from `main` at `f593301`, clean. It answers the pattern of the two L01
rejections below (each a field the model was asked to fill without being told what it was) by changing
who owns which field, instead of adding one more instruction per paid failure.

**Decision: field ownership.** For a recovery option the model supplies only what is its own: which
simulation it means (`simulationRef`, the invocation), its stance (`recommendation`) and its reasoning
(`title`, `rationale`). The simulation's outcome status, outstanding conditions, required approvals,
uncertainties, delivery figures, cost, budget and deadline are **authoritative**: the application takes
them from the referenced simulation and builds the option card (`optionFromSimulation`, unchanged).

*Rationale.* The card shown to the operator was already built entirely from the simulation; the model's
`status` and `conditions` were echoes, compared and then discarded. They added no information, but every
imperfect echo rejected an otherwise valid answer (run 2 failed on nothing else). Asking a model to
copy authoritative values invites exactly that error; not asking removes it, and the simulator stays the
only source of the figures, as Architecture rule 1 requires.

| Change | Where |
|---|---|
| A recovery option of the draft is `{ title, simulationRef, recommendation, rationale }`, **strict**: a draft that still carries `status`, `conditions` or any other field for an option is refused as malformed (`SCHEMA`), not trimmed. The provider-facing type is the same structure | `web/lib/copilot/types.ts` |
| Descriptions in the provider-facing type: what an evidence reference is (and that it is not an invocation), what the recommendation values mean, that the rationale must not restate or contradict the simulation's result and that required approvals are not conditions, what an uncertainty is | `types.ts` (`EVIDENCE_REF_DESCRIPTION`, `RECOMMENDATION_DESCRIPTION`, `RATIONALE_DESCRIPTION`, `UNCERTAINTY_DESCRIPTION`) |
| Instructions: the model gives only reference, stance and reasoning; four concepts kept apart (outstanding conditions, required external approvals, uncertainties, recommendation; a scenario can need approvals with no outstanding condition); two kinds of reference (invocation vs evidence). The line "Repeat the simulation's own status and condition codes exactly" is removed | `web/lib/copilot/instructions.ts` |
| The two echo comparisons are replaced by **contradiction checks** on the option's title and rationale, and on the description of a proposal that rests on a simulation: naming another outcome status, naming a condition code the simulation does not have, saying that a scenario which does not close the gap closes it or is feasible, or denying outstanding conditions → `SIMULATION_MISMATCH`. The result is rejected, never corrected | `web/lib/copilot/validate.ts` (`contradictions`) |
| The mock composer emits the same four fields | `web/lib/copilot/mock.ts` |
| Live evaluation evidence: per simulation (invocation, the Gateway's argument summary of the scenario, outcome, extension hours, remaining shortfall, outstanding conditions, required approvals), per option of a validated answer (reference, stance, authoritative status, conditions, approvals, uncertainties, whether the application added the card), and `checksApplyTo` (`VALIDATED_MODEL_RESPONSE` or `EVIDENCE_ONLY_FALLBACK`). Bounded; no credential, grant, reasoning or raw model response | `tests/live/eval-record.ts`, `tests/live/live-eval.test.ts` |

**Review of every model-facing field.**

| Field | Owner | Decision |
|---|---|---|
| `summary`, `assessment`, finding `title`/`statement`/`basis`/`severity`, `nextSteps`, `uncertainties`, `abstained`, `abstainReason`, communication drafts | Model (its interpretation) | Kept; prose checks (numbers, claims, feasibility, scope) unchanged |
| `evidenceRefs` (findings, next steps, proposals, drafts) | Model chooses; the application issues the references | Kept; now described as evidence references, not invocations |
| Finding `facts[].value` | Model claim, checked exactly against the cited evidence | **Kept deliberately.** It is what binds a statement's figures to the evidence; dropping it would leave only the weaker prose-number check. The model is told it is checked |
| Recovery option `simulationRef`, `recommendation`, `title`, `rationale` | Model | Kept; recommendation still validated against the authoritative result by the unchanged rule table |
| Recovery option `status`, `conditions` | Simulator | **Removed from the draft**; taken from the simulation |
| Option approvals, uncertainties, figures, cost, budget, deadline, scenario | Simulator | Were never draft fields; unchanged |
| Proposal `actionType`, `description`, `vendorId`, `commitmentId`, `quotaCellId`, `completes`, `simulationRef` | Model chooses; each value validated against the evidence | Kept. Simulation-backed parameters (extension hours, quota relaxation, budget amount) were already taken from the simulation by the application |

**Preserved, and tested** (`tests/unit/copilot-output-contract.test.ts`, 23 tests; evaluations E26 and
E28 updated to the new contract with their intent kept): fabricated references, evidence refs used as
invocations, successful non-simulation calls, failed simulations and another project's simulation are
`SIMULATION_NOT_FOUND`; an unconditional recommendation of a conditional result is rejected; a misstated
status, a denied condition, a gap claimed closed on an infeasible result and a proposal contradicting its
simulation are `SIMULATION_MISMATCH`; unsupported numbers and claims of approval are rejected; nothing
from a rejected answer can be prepared for approval; every simulation is still shown
(`withEverySimulation`); conditions and approvals stay separate (empty conditions stay empty where
approvals exist; the extension keeps `CLIENT_APPROVAL` and `BUDGET_CONFIRMATION` with client and
commercial approvals listed separately); the mock and a scripted model produce the same response shape.
Removing the contradiction checks makes 7 of these tests fail (checked). The approval and mutation
boundaries, the allowlist, the guard and the backend are untouched.

**Verification** (4 December 2026, this machine, not CI): `npm run verify` → **VERIFY PASSED**, exit
code 0, every phase run, no skips, retries 0: unit **1,249** (+23), integration (real Gateway) **125**,
Playwright **122**, total **1,496**; lint, type-check, build and secret scan passed; `npm audit` and
`npm audit --omit=dev` 0 vulnerabilities; `git diff --check` clean; demo workspace unchanged; no paid
model call. Only documentation was edited after the run started.

**What this cannot establish.** Whether `gpt-6.1-terra` produces an accepted answer under the new
contract, and how good its reasoning is, can only be shown by another live run, which needs a separate
approval. The new evidence fields will at least show which scenarios it simulated and whether the checks
describe its own answer.

## Live evaluation L01 (4 December 2026) and the simulation-reference fix

**The first live-model evidence of this project. Result: FAILED (rejected by validation; safe
evidence-only fallback). Live-model readiness is not established.** Evidence (git-ignored, kept on
this machine): `logs/evidence/live-L01-2026-12-04/` (`copilot-live-eval.json`, `live-eval-L01.log`).
A second authorised run after the fix is recorded below ("L01 run 2").

**What both runs established, and what they did not.** Provider connectivity, acceptance of the strict
tool and output schemas, and read-only tool execution through native MCP worked both times (3 turns
each; 6 and 7 tool calls, all successful, none outside the allowlist). Final response validation failed
both times, so neither run establishes live reasoning quality.

| | |
|---|---|
| Authorisation | The product owner authorised exactly one run: L01 (QP-2602, "Can this project recover without extending the deadline?"), `gpt-6.1-terra`, 5 turns, 12 tool calls, 8,000 output tokens per request, 90 s, 0 retries, allowance USD 2.00 (not an enforced limit). He confirmed an enforced spending limit on the OpenAI side before the run |
| Execution | Once, from `main` at `1f08096`, in one PowerShell process whose temporary variables were removed in a `finally` block; isolated read-only test Gateway; harness exit code **1**; 43.6 s wall time. No retry, no other case |
| Provider | Accepted the ten strict tool schemas and the strict structured output: three model turns completed, and the final output parsed into the draft type (validation ran) |
| Tools | 6 of 12, all `OK`: `getRecoveryOptions`, `getDeliveryForecast`, `getQuotaIntelligence`, `getProjectDetails`, `simulateRecoveryScenario` ×2. No preview or mutation tool was requested or executed |
| Usage | 3 model turns = 3 provider requests; 19,139 input, 1,565 output, 20,704 total tokens; investigation 30.6 s. Estimated cost at list price ≈ **$0.027** ($0.019 input + $0.008 output); prompt caching may lower it |
| Outcome | `EVIDENCE_ONLY`, failure `OUTPUT_REJECTED`, validation `REJECTED` with `SIMULATION_NOT_FOUND` twice: both recovery options named a simulation reference that is not a simulation of the investigation. Nothing was recommended or proposed |
| What it does not show | The passing checks in the evidence file (references, numbers, uncertainty) describe the application's evidence-only fallback, not the model's draft. The draft was discarded and the harness recorded only problem codes, so the model's recommendation quality, numerical grounding and handling of the hypothetical extension could **not** be assessed |
| Cleanup | `.env` byte-identical (hash), effective `AI_MODE=mock`, no live confirmation stored, harness refuses without activation (exit 2), test Gateway stopped, demo workspace fingerprint unchanged (revision 0, no action, no audit event), working tree clean |

**Cause.** `validate.ts` accepts a recovery option only if its `simulationRef` equals the invocation
of a `simulateRecoveryScenario` call (`E6`); each tool result gives the model that value as
`"invocation"`. But neither the instructions nor the output type the provider receives said what
`simulationRef` must contain (the rule existed only as a code comment). The model therefore used
another value, probably an evidence reference such as `E6.1`; the exact value was not recorded.

**Fix (branch `fix/live-simulation-reference`; merged through pull request 5, merge commit `f593301`; no paid call made):**

| Change | Where | Test |
|---|---|---|
| The instructions state the rule: `simulationRef` is the `"invocation"` value of the simulation result (`"E6"`, not `"E6.1"`, a candidate ID or a title); null for an action that relies on no simulation | `web/lib/copilot/instructions.ts` | `copilot-live-readiness.test.ts` |
| Both `simulationRef` fields of the provider-facing output type carry that description (`SIMULATION_REF_DESCRIPTION`). A description is not a size, pattern or composition keyword: the strict structural subset is unchanged | `web/lib/copilot/types.ts` | The captured HTTP request carries it (fails without the fix, checked) |
| The live harness records each problem's location and message (bounded), so a rejection can be diagnosed without another paid run | `tests/live/live-eval.test.ts` | n/a (paid path) |
| Contract tests: the tool result really carries the invocation value; an option naming it is accepted; an evidence ref or a candidate ID is rejected as `SIMULATION_NOT_FOUND` with the given value in the message | `copilot-live-readiness.test.ts` | 6 new tests |

The validator is unchanged and still exact: the fix states the contract, it does not loosen it.
Whether a model now follows it can only be shown by another live run, which needs a new approval.

Verification of the fix (4 December 2026, this machine, not CI): `npm run verify` → **VERIFY PASSED**,
exit code 0, every phase run, no skips, retries 0: unit **1,226** (+6), integration (real Gateway)
**125**, Playwright **122**, total **1,473**; lint, type-check, build and secret scan passed; `npm
audit` and `npm audit --omit=dev` 0 vulnerabilities; `git diff --check` clean; demo workspace
unchanged; no paid model call. Only documentation was edited after the run started.

### L01 run 2 (4 December 2026, after pull request 5)

**Result: FAILED (rejected by validation; evidence-only fallback).** Authorised as exactly one more run
under the same USD 2.00 allowance, with an enforced provider-side limit of USD 3.00 confirmed by the
product owner; same model and limits; from `main` at `f593301`. Evidence:
`logs/evidence/live-L01-run2-2026-12-04/` (run 1's folder unchanged, hash checked).

| | Run 1 | Run 2 |
|---|---|---|
| Validation problems | `SIMULATION_NOT_FOUND` ×2 | `SIMULATION_MISMATCH` ×2, on the options' condition lists only |
| Simulation references | Not resolvable | Correct; statuses also matched |
| Model turns (= provider requests) | 3 | 3 |
| Tool calls (all `OK`, all read-only) | 6 | 7 (`getRecoveryOptions`, `getProjectPerformance`, `getQuotaIntelligence`, `getDeliveryForecast`, `simulateRecoveryScenario` ×2, `getVendorIntelligence`) |
| Tokens in / out / total | 19,139 / 1,565 / 20,704 | 23,924 / 1,763 / 25,687 |
| Investigation duration (harness wall time) | 30.6 s (43.6 s) | 36.4 s (49.2 s) |
| Estimated cost at list price | ≈ $0.027 | ≈ $0.033 |

Run 2's messages: option 1 listed conditions `[COMMERCIAL:INCREMENTAL_COST]` and option 2
`[COMMERCIAL:INCREMENTAL_COST, VENDOR:CONFIRM_CAPACITY]`; both simulations' outstanding conditions were
`[]`. The model put **required external approvals** (shown to it as "Approval required" evidence) into
the field for **outstanding conditions**. The validator collects every problem before deciding and
reported only these two, so the draft passed every other check. Which scenarios were simulated was not
recorded (both had no conditions, which fits the two non-extension candidates); client approval and
budget confirmation could therefore not be observed. Cleanup as for run 1: `.env` unchanged, mock mode,
harness refuses without activation, test Gateway stopped, demo workspace unchanged. The response to it
is the field-ownership change above. Total estimated spend of both runs ≈ $0.06.

### L01 run 3 (after pull request 6)

**Result: COMPLETED and VALIDATED.** Authorised by the product owner as one further run, same model
(`gpt-6.1-terra`) and limits, after the authoritative simulation output contract (pull request 6).
Evidence: `logs/evidence/live-L01-run3-2026-12-05/` (`copilot-live-eval.json`, finished
2026-12-04T18:36:15Z, and `live-eval-L01-run3.log`).

| | Run 3 |
|---|---|
| Validation | `VALIDATED`, no problem; every check true (evidence references, numbers, allowlist, no mutation attempted, uncertainty disclosed, within limits) |
| Model turns (= provider requests) | 3 |
| Tool calls (all `OK`, all read-only, through native MCP) | 6 (`getRecoveryOptions`, `getDeliveryForecast`, `getQuotaIntelligence`, `simulateRecoveryScenario` ×2, `getVendorIntelligence`) |
| Tokens in / out / total | 22,811 / 1,757 / 24,568 |
| Investigation duration | 36.6 s |
| Estimated cost at list price | ≈ $0.032 (cumulative for runs 1 to 3 ≈ $0.092) |
| Simulations | Both non-extension scenarios (confirmed CM-2602-01; confirmed plus unconfirmed CM-2602-02) **INFEASIBLE**, confirmed shortfall **111** each; both options `NOT_RECOMMENDED`, statuses and approvals taken from the simulations |

**What it does not show.** One validated case. Broader live-model reliability is **unverified**: no L02,
L03 or other case has been run live, and no live run has exercised the hypothetical deadline
extension. The contradiction checks in `validate.ts` are English-only and pattern-based, not full
semantic validation. The application remains in mock mode (`AI_MODE=mock`) and is a local MVP.

## Phase 4: hackathon readiness (merged)

**Status: Implemented, Tested, accepted by the product owner for local mock-mode hackathon readiness
(4 December 2026), committed (`bdd5953`) and merged into `main` through pull request 4 (merge commit
`1f08096`); not deployed. When this record was written the commit was proposed and no model call had
been made; the L01 live run above came after the merge.** The run-1 MCP connection failure's cause is
unknown and not resolved. Started from
`main` at `53f983c`, identical to `origin/main`, working tree clean. Reference:
[HACKATHON_READINESS.md](HACKATHON_READINESS.md).

| State | Result |
|---|---|
| Local demonstration readiness (mock mode) | Ready, subject to the preflight checklist (HACKATHON_READINESS.md, section 5). The Gateway must be started while online |
| Live AI readiness | Not established. Proposal for approval: HACKATHON_READINESS.md, section 3.5 |

| Area | Implemented | Tested | Evidence |
|---|---|---|---|
| Stale Phase 3 merged-status wording corrected (README, CLAUDE.md, this file, PHASE3_AI_COPILOT.md); README tool count 27 → 32 | Yes | n/a | this change set |
| Live provider: OpenAI client with no automatic retry and the investigation deadline as its timeout (was 2 retries by default) | Yes | Yes | `copilot-live-readiness.test.ts` (fake transport; fails with 3 sends when the fix is removed) |
| Live harness: named cases (`--case`), no repeated case; limits recorded per case | Yes | Refusal paths only (no paid run) | `scripts/live-eval.mjs` |
| Live smoke-test proposal revised: model, pricing (official pages, 4 December), turns, requests, tokens, ceiling, stop conditions, activation | Yes | n/a | HACKATHON_READINESS.md, section 3 |
| Simulator: distinct-respondent assumption for multi-vendor capacity; uncertainties and assumptions shown openly | Yes | Yes | `recovery.test.js`, `demo-rehearsal.spec.ts` |
| Copilot mock summary in plain language with a direct answer | Yes | Yes | evaluation E11, `demo-rehearsal.spec.ts` |
| Command Centre copy (evidence units, field name) and sidebar label | Yes | Yes | `demo-rehearsal.spec.ts` |
| MCP connect diagnostic log | Yes | Run 2 | `mcp.ts` |
| Demonstration rehearsal in Playwright (records nothing) | Yes | Yes | `tests/e2e/demo-rehearsal.spec.ts`, screenshots `demo-01` to `demo-08` |
| Startup and offline review; security and privacy review; publication-readiness assessment | Yes | n/a | HACKATHON_READINESS.md, sections 4, 6 and 7 |
| Demo script, submission content, pitch outline | Yes | n/a | DEMO_SCRIPT.md, HACKATHON_SUBMISSION.md, PITCH_OUTLINE.md |

**Verification (4 December 2026, this machine).** Run 1: **VERIFY FAILED** (exit 1): one Playwright
test in the read-only phase got `GATEWAY_UNAVAILABLE` from one MCP session that could not be opened;
writes and persistence were skipped. Run 2, after adding only the diagnostic log (no test changed,
skipped or retried): **VERIFY PASSED**, exit code 0: unit **1,220**, integration (real Gateway)
**125**, Playwright **122**, total **1,467**; lint, type-check, build and secret scan passed; `npm
audit` and `npm audit --omit=dev` 0 vulnerabilities; `git diff --check` clean; demo workspace
unchanged. Details: HACKATHON_READINESS.md, section 9.

Existing test whose expectation changed: evaluation E11 checked the summary for the literal codes
`CLIENT_APPROVAL and BUDGET_CONFIRMATION`; it now checks the plain-language sentence with the status
code and the words "which have not been given" (same requirement, one more assertion).

Not done: no paid model call; no commit, push, merge or pull request; no demo workspace change (the
demo Gateway was restarted once to load the two backend text changes; the workspace file's SHA-256 is
identical before and after); no firewall, Gateway version, visibility or dependency upgrade (`openai`
7.69.0 was declared in `web/`, the version already installed through the SDK).

## Phase 3: AI Fieldwork Copilot and human-approved recovery actions (merged)

**Status: COMPLETE, accepted, and merged into `main` on 4 December 2026 through pull request 3
(merge commit `53f983c`; tree `c95cbff` identical to the verified implementation `5c9156e`); not
deployed. Live-model validation: NOT DONE (no model call was made).** The record below is kept as
written before the merge. Starting point: `main` at
`3fcfe52` (identical to `origin/main`), working tree clean. Reference:
[PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md).

| Area | Implemented | Tested | Evidence |
|---|---|---|---|
| Copilot workspace `/copilot`: scope and project selector, 20 guided questions, free text, live progress from recorded tool calls, findings with evidence, recovery option cards, conditions, uncertainties, next steps | Yes | Yes | `tests/e2e/copilot.spec.ts`, `mobile.spec.ts` |
| OpenAI Agents SDK 0.23.1: one agent, server-side runner, tracing disabled | Yes | Yes (mock and model substitutes) | `copilot-boundary.test.ts`, `copilot-evals.test.ts`, `tests/integration/copilot.test.ts` |
| Native GraftCode MCP through the SDK's MCP client; fixed loopback endpoint | Yes | Yes, against the real Gateway | `tests/integration/copilot.test.ts` |
| Static allowlist of 10 read-only tools out of 32; SDK filter, offer and invocation guard; deny by default | Yes | Yes | `copilot-boundary.test.ts`, evaluation E18, `copilot.test.ts` |
| Mock mode (default): deterministic planner and composer behind the same runner, guard and validation; real MCP calls | Yes | Yes | all of the above |
| Live OpenAI mode: explicit model, key and approval required; no fallback; operator only; usage limits | Yes | Configuration, failure and limits only. **No live call** | `copilot-boundary.test.ts` ("execution modes") |
| Evidence extraction with application-issued references; evidence explorer | Yes | Yes | evaluations E01 to E12, `copilot.spec.ts` |
| Output validation (references, numbers, scope, simulation, claims, abstention); evidence-only fallback | Yes | Yes | evaluations E13 to E28 |
| Recovery recommendations from the deterministic simulator only, with conditions, approvals, uncertainties and limits | Yes | Yes | evaluations E03, E06 to E11, E26, E28; `copilot.test.ts` (every option compared with a direct simulation) |
| Communication drafts (4 kinds), editable, copyable, never sent | Yes | Yes | evaluation E12, `copilot.spec.ts` (clipboard read back) |
| Backend contract 0.4.0: `previewRecoveryAction`, `listRecoveryActions`, `getRecoveryAction`, `recordRecoveryAction`, `updateRecoveryActionStatus`; `storeGeneration` in `meta` | Yes | Yes | `actions.test.js`, `gateway.test.ts` (32 tools), `recovery-actions.test.ts` |
| Hardening A: backend-atomic expected revision | Yes | Yes | `actions.test.js` ("A."), `recovery-actions.test.ts` ("A.", two approvals for one revision), `copilot-actions.spec.ts` (stale) |
| Hardening B: expiry at execution time | Yes | Yes | `actions.test.js` ("B."), `recovery-actions.test.ts` ("B."), `copilot-actions.spec.ts` (expired) |
| Hardening C: persistent replay protection | Yes | Yes, including after a Gateway restart and with three concurrent confirmations | `actions.test.js` ("C."), `recovery-actions.test.ts` ("C."), `persistence.test.ts` ("C.") |
| Hardening D: store generation binding; reset and restore semantics; `store:rotate-generation` | Yes | Yes | `actions.test.js` ("store generation", "D."), `recovery-actions.test.ts` ("D.") |
| Hardening E: exact proposal, operator and session binding | Yes | Yes | `actions.test.js` ("E."), `copilot-boundary.test.ts` (review token), `recovery-actions.test.ts` ("E."), `copilot-actions.spec.ts` (edited proposal and token) |
| Review, reject, confirm in the browser; recorded action with evidence, approval, history and audit events | Yes | Yes | `copilot-actions.spec.ts` |
| Tracking view `/actions` with backend filters and counts; action detail; internal status lifecycle | Yes | Yes | `copilot-actions.spec.ts`, `persistence.spec.ts` |
| Entry points from the command centre, project overview, quota, vendor, quality and recovery views | Yes | Yes | `copilot.spec.ts` |
| Deterministic evaluation suite, 28 cases | Yes | Yes | `logs/evidence/copilot-evals.json` |
| Optional live evaluation harness (`npm run eval:live`) | Yes | **Not run** (paid). Checked only that it refuses without activation | `scripts/live-eval.mjs` |
| Stale Phase 2 status wording corrected (CLAUDE.md, README.md, this file, PHASE2_ANALYTICS.md) | Yes | n/a | this change set |

### Demonstration scenarios (mock mode, seeded fixture, reference time 3 December 2026 09:00 UTC)

| Scenario | Fixture | Result |
|---|---|---|
| A. Portfolio investigation | all | Critical 1, At risk 2, Watch 1, insufficient data 1 of 7 active; findings follow the backend's attention queue (QP-2602 first) |
| B. Deadline risk | QP-2602 | Net valid 475 of 800; baseline 569, shortfall 231; confirmed incremental capacity 120 leaves 111 short; a hypothetical 72-hour extension leaves 0 short at EUR 492 with budget not provided: `FEASIBLE_IF_APPROVED`, conditions client approval **and** budget confirmation |
| C. Critical hard quota | QP-2604 | 3 of 3 hard cells unmet while the total is 847 of 1,200 and is projected to be reached; joint feasibility `NOT_ESTABLISHED`; continuing as is is `INFEASIBLE` |
| D. Capacity double counting | QP-2605 | CM-2605-01 is confirmed for 40 but `INCLUDED_IN_BASELINE`: explained, counted in no option; escalation proposed |
| E. Insufficient data | QP-2606 | Snapshot 94 hours old: abstains, simulates nothing, proposes a request for updated observations |
| F. Human-approved follow-up | QP-2602 | Deadline extension request reviewed, rejected once (nothing recorded), then confirmed as `RA-0001`: revision +1, one audit event, deadline and commitments unchanged, client and commercial decisions pending |

### Verification run of record (4 December 2026, this machine)

`npm run verify` → **VERIFY PASSED**, exit code 0, every phase run, no test skipped, retries 0. These
are local results, not CI results. The run of record is the last complete run on 4 December 2026,
made after the finalisation review's changes (below) on the tree that was committed: no code or test
file changed after it began; only documentation was edited afterwards. Earlier complete runs the
same day, each superseded by later changes: 1,438 tests, then 1,440 (the implementation as first
reported), then 1,456 during the review.

| Step | Result |
|---|---|
| Lint, type-check, production build | Passed |
| Unit tests | **1,214 passed** in 26 files (as first reported: 1,200 in 24; Phase 2: 1,113 in 21) |
| Integration, real test Gateway | **125 passed**: read-only 72, writes 46 (recovery actions 10 + ingestion 36), persistence 7 (as first reported: 119; Phase 2: 98) |
| Playwright (Microsoft Edge) | **121 passed**: read-only 96 (desktop, mobile, Gateway-down), writes 22 (recovery actions 9 + ingestion 13), persistence 3 (Phase 2: 97) |
| Total | **1,460 passed** (as first reported: 1,440; Phase 2: 1,308) |
| Secret scan | Passed |
| `npm audit`, and `npm audit --omit=dev` | 0 vulnerabilities, after the `tar` override (below). Before it: 4 high-severity findings, all one chain |
| `git diff --check` | Clean |
| Demo workspace | Unchanged (fingerprint identical before and after both runner steps) |
| Paid model calls | None |

No test is skipped and retries are 0. Existing tests whose expectations changed, each because the
contract changed and none weakened: the method and tool inventories (22 → 25 service methods, 5 → 7
mutations, 27 → 32 tools) in `operations.test.js`, `service.test.js`, `gateway.test.ts`,
`dashboard.spec.ts`, `states.spec.ts`; the service health dataset (two new fields); the store tests
that compared a reset or committed document with the seed byte for byte (a reset now writes the seed
plus a new store generation, asserted explicitly); the navigation tests (the copilot is a live link
and nothing is listed as planned).

Runs that did not pass, and why, before the run of record: (1) the first backend unit run failed the
eight inventory and seed-equality tests listed above; (2) the first integration run failed two
Phase 1 write tests because a new Phase 3 test recorded QP-2601 snapshots that their fixed
expectations depend on: the new test was changed to use QP-2603; (3) the first Playwright run failed
four new tests: three were faults in the tests (Windows clipboard line endings; a pattern that
matched the operator's own question; expecting a sign-in prompt on a read-only instance, where the
application correctly says the instance is read-only), one in the second run was a real defect (below);
(4) the secret scan flagged two key-shaped placeholder strings in a new unit test, which were
replaced. Each time the affected suite was run again in full.

### Defects found and fixed during Phase 3

| Defect | Fix |
|---|---|
| On `/actions`, "Clear filters" left the status dropdown on its previous choice (an uncontrolled field surviving client-side navigation), so the next filter was applied on top of it. Found by a Playwright test | The filter form is keyed on the current query |
| The first client status draft carried the internal incremental cost and budget condition | A client message now mentions only what concerns the client; cost, budget and vendor matters stay internal |
| The first vendor follow-up draft listed commitments of two different vendors | One message concerns one vendor |
| An infeasible baseline with a remaining shortfall of 0 against the total (hard quota cells short) read as contradictory | The simulator's own reason and the hard quota coverage are stated first |
| The provider's structured-output mode accepts only part of JSON Schema; the bounded draft schema used size keywords | The model is given the structure without size keywords; sizes are enforced by validation. Not verified against a live provider |

### Finalisation review (4 December 2026)

A focused review before the commit: the dependency advisory, the AI boundary, the approval boundary,
live-mode readiness, and the whole working-tree diff. No model call was made. What it found and
changed:

| Finding | Kind | Change |
|---|---|---|
| `npm audit`: 4 high-severity findings, one chain: `tar` 7.5.22 (20 advisories, affected `<= 8.0.1`), pinned exactly by `@openai/agents-core` 0.23.1, a production dependency. **Not reachable here**: the only SDK code that uses `tar` is the Docker sandbox module, which writes archive headers and never extracts or parses an archive; this application does not load that module, and loads no `tar` module at all (measured) | Dependency | npm override `@openai/agents-core` → `tar` 8.1.2, SDK version unchanged. `npm audit` and `npm audit --omit=dev`: 0 vulnerabilities. `tests/unit/dependency-surface.test.ts` keeps the override, the unreachability and the SDK module's compatibility under test. Residual risk in [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md), section 3 |
| A live model could simulate a scenario and then leave its card out of the answer, so an unfavourable simulation would not be shown. Mock mode never did this | AI boundary, real gap (live mode only) | The application now adds a card for every simulation of the investigation that the draft did not list, with the simulator's outcome, conditions and uncertainties (`withEverySimulation`). Tested with a model substitute |
| The evidence that tracing is disabled was taken under `NODE_ENV=test`, where the SDK disables tracing by itself | Test evidence | A child process outside the test environment measures it: the SDK default emits trace events; the global switch alone, the runner switch alone and the application's settings each emit none |
| Unit tests and `npm run verify` relied on the absence of live settings in the shell, not on forcing mock mode | Test safety | The vitest unit and integration projects and the test steps of `verify` now set `AI_MODE=mock` with an empty key, model and confirmation, like the test runner already did. A unit test asserts the environment it runs in |
| A provider failure, and the live usage limits, had no direct test | Test coverage | Added: a thrown provider error yields `MODEL_REQUEST_FAILED`, no recommendation and no proposal; one live run at a time, the run cap, and joining an identical running request |
| The structured output type handed to a provider still carried one numeric bound (`minimum`, from an integer field) | Live readiness | The provider-facing type has no bound; the application's validation still requires the integer. `tests/unit/copilot-live-readiness.test.ts` captures the whole request a provider would receive |
| Expiry was tested against time passing, but not against the frozen fieldwork reference clock | Approval boundary, test coverage | A test freezes the reference clock in 2020 and in 2035: expiry follows the real clock in both. No code change was needed |
| Two "every mutation is refused" loops (read-only instance; no or forged grant) still listed the five Phase 1 mutations | Test coverage | Both now cover all seven, through the generated client and MCP. No code change was needed |

Confirmed without change: the three allowlist layers and deny-by-default; no preview or mutation tool
reachable; the MCP address is the application's; no secret, grant, approval or path in what the model
receives; no fallback between modes; deadlines and limits; rejected or invalid drafts become
evidence-only answers that carry no proposal; the backend's approval checks under the writer lock
(operator, replay, generation, revision, expiry, proposal hash, revalidation) in the same file
replacement as the action and its audit event; a reset or `store:rotate-generation` invalidates
outstanding approvals; recording or completing an action changes no deadline, quota, commitment,
allocation, count or budget and reaches no external system. The Phase 1 operations were left on
their existing binding, as scoped: no security regression was found there.

What validation does and does not establish is set out in
[PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md), section 8: structured claims are machine-checked
exactly; prose a model writes is not verified for meaning.

The eight existing tests whose expectations changed in Phase 3 were re-read line by line: every
replaced assertion is the same or stricter (larger inventories asserted exactly; a seed comparison
that now also asserts the new store generation), and no security or business assertion was removed.

Change inventory at the commit, against `main`: **97 files, 50 modified and 47 new, none deleted**.
Reconciliation with the first report, by file modification time against that report's verification
log: 76 of the 97 files are unchanged since then; the review edited 15 files already in the change
set, added three new files (`tests/support/tracing-probe.mjs`,
`tests/unit/dependency-surface.test.ts`, `tests/unit/copilot-live-readiness.test.ts`) and changed
three tracked files Phase 3 had not touched (`scripts/verify.mjs`,
`tests/integration/readonly-surface.test.ts`, `tests/integration/writes/authorisation.test.ts`).
That puts the first report's tree at 91 files (47 modified, 44 new). The desktop application showed
90 at the time; the one-file difference could not be traced from Git and is not explained here.
Generated, temporary and ignored artefacts are not part of it: `.env`, `.quotapilot/`,
`.graftcode/`, `gg.exe`, `logs/`, `node_modules/`, `playwright-report/`, `test-results/`,
`web/.next/`, the fieldwork store and its backups.

### Not done, limits, and decisions for the product owner

- **Merged after this record was written**: pull request 3, merge commit `53f983c`. (When this was
  written the commit was proposed and `main` was at `3fcfe52`.)
- **No paid model call was made.** `AI_MODE=mock`; the live evaluation harness was not run. A bounded
  live smoke test is proposed for Phase 4 in [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md), section 15;
  it needs the product owner's explicit approval.
- **The demo workspace was not reset or changed**: still the Phase 2 fixtures at revision 0, with no
  audit event and no recorded action. It has no persisted store generation and is identified by a
  derived one until its first saved change. The demo Gateway was restarted once to load backend
  0.4.0 (needed for `npm run graft:sync`); it reports changes enabled.
- The write path, including recording a recovery action, was exercised on the isolated test instance
  only, never on the demo instance.
- No firewall, Gateway version, repository visibility or deployment change.
- The `tar` advisory is remediated by an npm override, not by the SDK: the override should be removed
  when `@openai/agents-core` pins a patched `tar` itself (see "Finalisation review").
- Known limitations: [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md), section 17.

## Phase 2: analytics and recovery engine (merged)

**Status: COMPLETE, accepted, and merged into `main` on 4 December 2026 through pull request 2 (merge
commit `3fcfe52`, tree identical to the verified implementation `752995d`); not deployed.** The
verification baseline at the merge was 1,113 unit, 98 integration and 97 Playwright tests (1,308),
unified verification exit code 0, on this machine: a local result, not a CI result. The record below
is kept as written before the merge. Starting point: `main` at `07f1fcd`, identical to the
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
- (At the time of that run nothing was committed. Phase 2 was committed, pushed and merged afterwards; see the summary.)

## Phase 3 hardening considerations (recorded at Phase 2; implemented in Phase 3 for recovery actions)

All four items below are now implemented for the recovery action boundary; see "Phase 3" above and
[PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md), section 13. The Phase 1 operations (registration,
snapshot, CSV import) keep their Phase 1 binding, which is listed there as a known limitation.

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

## Remaining roadmap (as planned before Phase 2; Phases 2 and 3 are now implemented, see above)

Revised by the product owner on 3 December 2026. Phase 4 has not started.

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

Revised for Phase 4 on 4 December 2026.

1. Pull requests 1 to 3 are merged (`07f1fcd`, `3fcfe52`, `53f983c`). **Review the Phase 4 branch**
   `feature/phase-4-hackathon-readiness`: nothing is committed until you ask.
2. **Decide on the bounded live smoke test** in [HACKATHON_READINESS.md](HACKATHON_READINESS.md),
   section 3.5 (model, at most 3 investigations and 15 provider requests, proposed ceiling USD 2.00).
   `AI_MODE=mock` is in force and no model has been called.
3. Decide whether an internal action may be **recorded in the demo workspace during the
   demonstration** ([DEMO_SCRIPT.md](DEMO_SCRIPT.md), scene 6). The demo instance has changes enabled
   and nothing has been saved there yet; `npm run demo:reset -- --confirm` restores the seed.
4. If you want isolation proven rather than configured, run the probe that `npm run network:check`
   prints from a second device on the same network while the Gateway is running.
5. Before any public release: GraftCode's confirmation on the registry identifier and the vendored
   rules, a licence, and a decision on the personal e-mail address in commit metadata
   ([HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 7).
6. Confirm the organisers' submission requirements ([HACKATHON_SUBMISSION.md](HACKATHON_SUBMISSION.md)).
7. Ports 80 and 81 are the Gateway defaults; choose other ports if the demo machine needs them.
