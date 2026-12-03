# Phase 2: analytics and recovery engine

Status: implemented, tested, accepted and **merged into `main`** on 4 December 2026 through pull
request 2 (merge commit `3fcfe52`; the merged tree is identical to the verified implementation
`752995d` on `feature/phase-2-analytics-recovery`, which started from `main` at `07f1fcd`). **Not
deployed.** Verification baseline at the merge: 1,113 unit, 98 integration and 97 Playwright tests
(1,308), unified verification exit code 0, on this machine (not a CI result). Phase 3 builds on it:
see [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md); the backend is now 0.4.0 with 32 MCP tools.
See [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) for the verification record and
[Approved business decisions](#decisions) below.

Everything here is deterministic and read-only. All figures are calculated by the backend
(`services/fieldwork/src/analytics.js`, `recovery.js`, `tzrules.js`) on top of the Phase 1 functions in
`calculations.js` and `performance.js`, which remain the single implementation of each metric. The
web app renders the results; it does not recalculate them. All data is synthetic.

## Contents

1. [Backend contracts (GraftCode)](#backend-contracts)
2. [Analytical policy](#analytical-policy)
3. [Portfolio command centre and attention queue](#portfolio)
4. [Survey performance, incidence and LOI](#survey-performance)
5. [Calendar days, intervals and checkpoints](#calendar-days)
6. [Quota intelligence](#quota-intelligence)
7. [Vendor intelligence](#vendor-intelligence)
8. [Quality and replacement](#quality)
9. [Explainable delivery forecast](#forecast)
10. [Recovery engine](#recovery)
11. [Synthetic demonstration scenarios](#scenarios)
12. [Phase 3 integration requirements](#phase-3)
13. [Limitations](#limitations)
14. [Approved business decisions (3 December 2026)](#decisions)
15. [Time-zone rules: scope, validation and maintenance](#timezones)

<a id="backend-contracts"></a>
## 1. Backend contracts (GraftCode)

Eight read-only methods were added to `FieldworkService` (backend and generated client `0.3.2`;
0.3.0 introduced them, 0.3.1 added the capacity basis, the budget-pending outcome and the delivery
outlook, 0.3.2 the overlap and timing constraints and `outcome.conditions`). The
Gateway publishes them as native MCP tools: **27 tools** in total (19 from Phase 1 + 8). None takes a
grant; none changes data. Each first JSDoc sentence ends with "(read-only)."

| Method | Argument | Returns |
|---|---|---|
| `getPortfolioIntelligence` | `filtersJson` (`{}` for all) | KPIs with reporting coverage, monitoring rows, attention queue, filter options |
| `getSurveyPerformance` | `projectId` | traffic outcomes, incidence, LOI, series, intervals, calendar days, checkpoints, findings |
| `getQuotaIntelligence` | `projectId` | groups and cells with pace, projection, status; outstanding hard requirements; joint feasibility |
| `getVendorIntelligence` | `projectId`, or `ALL` | per-project vendor analysis, or the portfolio vendor overview |
| `getQualityIntelligence` | `projectId` | quality position, series, intervals, reopened quota requirements, vendor rejections |
| `getDeliveryForecast` | `projectId` | explainable baseline forecast with quota feasibility and evidence availability |
| `getRecoveryOptions` | `projectId` | baseline, commitments with eligibility, vendors, quota cells, simulated candidate scenarios |
| `simulateRecoveryScenario` | `scenarioJson` | outcome, aggregate and quota results, contributions, cost, budget, constraints, approvals, assumptions, evidence |

Conventions of every analytical output (for the Phase 3 agent):

- A `context` block: project ID and name, stage, time zone, reference time, `rulesVersion`
  (`phase1-provisional-1`) and `analyticsVersion` (`phase2-provisional-1`); the envelope `meta` carries
  the store revision, runtime mode and clock mode.
- Findings: `{ code, severity, basis, message, evidence, hypotheses?, hypothesisNote?, nextStep?, link? }`.
  `severity` is CRITICAL, AT_RISK, WATCH or INFO. `basis` says what kind of statement it is: OBSERVED
  (fact), CALCULATED (deterministic), PROJECTION (conditional estimate), MISSING_DATA,
  HUMAN_DECISION. `hypotheses` are possible contributing factors, never established causes.
- Unknown values are `null`, never 0. Evidence cites snapshot, observation and commitment IDs.
- Strict input: an unknown filter or scenario field is refused by name (`INVALID_FILTERS`,
  `INVALID_SCENARIO` with every problem listed); `STALE_REVISION` when a scenario names a store
  revision that is no longer current.

Data model changes (both optional and backward compatible):

- `cpiBasis` on allocations and commitments (`VALID_COMPLETE` or `GROSS_COMPLETE`; `null` = not
  declared), CSV column `cpi_basis`.
- `capacityBasis` on commitments (`INCREMENTAL`, `INCLUDED_IN_BASELINE` or `UNKNOWN`; `null` or
  absent = unknown), CSV column `capacity_basis`. A record without it is never read as incremental.

<a id="analytical-policy"></a>
## 2. Analytical policy

`ANALYTICS` in `src/rules.js` (version `phase2-provisional-1`). Provisional, configurable product
defaults, not industry standards. The Phase 1 risk classification (`RULES`) is unchanged.

| Setting | Value | Use |
|---|---|---|
| `checkpointsPct` | 30, 50, 70 | completion checkpoints |
| `deadlineHorizonDays` | 3 | "upcoming deadline" |
| `incidenceShiftPoints` | 5 pp | recent window lower than the window before it → `INCIDENCE_DECLINING` |
| `outcomeShareShiftPoints` | 3 pp of starts | over-quota or dropout share rising |
| `vendorRejectionGapPoints` | 5 pp | vendor rejection rate above the pooled rate of the project's other vendors |
| `commitmentStaleAfterHours` | 72 | commitment possibly out of date |
| `missingDataAttentionSeverity` | AT_RISK | severity of stale or missing data in the attention queue |
| `maxExtensionHours` | 336 | longest hypothetical extension simulated |
| `maxScenarioActions` | 20 | actions per scenario |

<a id="portfolio"></a>
## 3. Portfolio command centre and attention queue

- Filters (client, market, stage, risk, freshness, deadline window, search) and sorting are applied
  **in the backend**, so rows, KPIs and the attention queue all follow the same scope. Unknown values
  sort last in either direction.
- Aggregates cover **active** projects in scope only. Sums add each project's latest cumulative
  observation (different projects, so no double counting); a project whose figure is unknown is left
  out and counted (`projectsReporting` of `projectsInScope`). Stale projects count at their last known
  figures. No cross-project daily totals are produced (projects observe in different time zones).
- KPIs: active, on track, watch / at risk, critical, insufficient data, soft launch review, target,
  gross, net valid, confirmed rejections, outstanding, pending review (with coverage), upcoming
  deadlines, critical hard quota cells, projects requiring intervention (an active project with at
  least one Critical or At-risk attention item), freshness distribution.
- Attention queue: deterministic items from the Phase 1 risk reasons plus Phase 2 quota and vendor
  findings, each with severity, evidence, observed time, next step and a link to the relevant view.
  Ordered by severity, then nearest deadline, then project and code. Labelled rule-based, not AI.
  Item severity grades the finding; the project's risk level remains the Phase 1 classification
  (for example QP-2604 is "Watch" overall while its 55+ cell is a critical item).

<a id="survey-performance"></a>
## 4. Survey performance, incidence and LOI

- **Traffic outcomes**: gross completes, screening terminates, over-quotas (and qualified
  over-quotas), dropouts, technical failures and respondents in progress, as shares of starts. A share
  is given only where both counts are known; with an unreported outcome the shares do not add up to
  100% and the page says so; in-progress is then an upper bound (Phase 1 rule). Confirmed rejections
  and pending reviews are a breakdown of gross completes, not another outcome.
- **Incidence** under the project's policy (A default; B only with qualified over-quotas):
  cumulative; the window before the pace window (cumulative to its start); the recent window
  (differences of cumulative counts across the 72-hour pace window). Deviation is reported both in
  percentage points and relative %. Rates are never averaged: windows and intervals use
  numerator/denominator differences, and only when the differences are valid (non-negative) and the
  definition is the same at both ends. A change of calculable definition is listed as a break and
  values across it are not compared. Below `incidence.minScreened` (50) a rate is shown, not graded.
  Source-reported incidence is shown separately and never combined with the calculated rate.
- **LOI**: the source's cumulative median, in minutes, with expected, ratio, deviation and the
  tolerance (`loi.watchRatioAbove` 1.25). Medians are never averaged across snapshots, vendors or
  projects; no portfolio LOI statistic is produced.
- **Findings** (hypotheses attached where useful): INCIDENCE_BELOW_EXPECTED, INCIDENCE_DECLINING,
  INCIDENCE_DEFINITION_CHANGED, LOI_ABOVE_TOLERANCE, LOI_NOT_REPORTED_RECENTLY,
  OVER_QUOTA_SHARE_INCREASED, DROPOUT_SHARE_INCREASED, TECHNICAL_FAILURES_NOT_REPORTED,
  TRAFFIC_NOT_REPORTED, NET_VALID_FELL.

<a id="calendar-days"></a>
## 5. Calendar days, intervals and checkpoints

- **Intervals**: changes between consecutive current snapshots over the actual elapsed time.
  Superseded snapshots take no part; they are listed under `corrections` and in the snapshot history.
- **Calendar days** use the project's local time zone. The Gateway's runtime has no `Intl` time-zone
  data, so `src/tzrules.js` holds the current offset rules of 165 zones (EU, US, AU, NZ rule families
  and fixed offsets); the unit tests compare every listed zone with full ICU data at thousands of
  instants and around every transition from 2025 to 2028. Zones whose rules change in that period
  (America/Vancouver, America/Edmonton) and complex zones (for example Africa/Casablanca) are
  reported as unsupported, and no day buckets are produced for them rather than guessed.
- For each local day: `NO_OBSERVATION` (no figure, never zero), `FIRST_OBSERVED_DAY`,
  `CONSECUTIVE_DAY_CHANGE` (change since the previous day's last observation) or `MULTI_DAY_INTERVAL`
  (the change spans several days; it is not assigned to the last day, and an average per day is
  given only as a labelled ESTIMATE). Day lengths of 23 or 25 hours are shown on DST days. Rolling
  pace and deadlines use elapsed UTC time.
- **Checkpoints** (30/50/70% of target): the first observation at or above the threshold, with the
  observations it was reached between. No crossing time is invented. If net valid later falls back
  below, that is shown.

<a id="quota-intelligence"></a>
## 6. Quota intelligence

Per cell: attributes, hard/soft, target, latest valid count, remaining, completion, lag behind
overall completion, freshness, required pace, observed pace (the cell's own observations over the
project's pace window and scope), illustrative constant-pace projection, status and reasons, history,
falls (reopened requirements), vendor-by-quota observations (separate grain) and commitments.

Cell status: MET, ON_TRACK, WATCH, AT_RISK, CRITICAL (projected shortfall ≥ 10% of the cell target,
the Phase 1 `shortfall.criticalShareOfTarget`), INSUFFICIENT_DATA, NOT_PROJECTED, CLOSED_UNMET. A
cell is projected only when the project itself has a baseline projection and the cell's data is not
stale. A **soft** cell is never graded above WATCH and never listed as a hard requirement.

Rules kept: groups are never added together; a group-level remaining figure exists only for a
declared, fully reported partition; project-level vendor capacity is not assumed to reach any cell.
**Joint feasibility** is `NOT_ESTABLISHED` when two marginal groups overlap and no interlocked group
observes their intersections, `OBSERVED` otherwise. **Delivery against the specification**:
`DELIVERED` only when the target is covered and every hard cell is met;
`TARGET_COVERED_HARD_QUOTA_UNMET` when the total is covered but a hard cell is short (not delivered as
specified); `TARGET_COVERED_HARD_QUOTA_UNKNOWN` when a hard cell has no observation. Interlocked
groups of two dimensions are drawn as a matrix; any other structure uses the cell table.

<a id="vendor-intelligence"></a>
## 7. Vendor intelligence

Per vendor: allocation (with CPI, currency, declared basis), latest observation, valid delivered,
remaining allocation, rejection rate (graded from 30 gross), incidence (graded from 50 screened),
median LOI, observed valid pace, freshness, missing fields, commitments with timing (before / after
the deadline / not stated) and age, and a capacity breakdown that keeps allocation, remaining
allocation, confirmed and unconfirmed additional capacity and unknown or declined records apart.

Comparison happens inside one project (same audience and quotas): a vendor's rejection rate against
the rate pooled from the counts of the project's other graded vendors; incidence only for vendors
with a calculable rate above minimum volume; LOI side by side; agreed CPIs only within one currency
and one declared billing basis. No composite score, no currency conversion. Missing data is reported
as missing, never as poor performance, and a higher rate is a reason to follow up, not proof of fault.
The portfolio overview (`ALL`) sums each project's latest observation and pools rates from counts,
labelled as context because audiences differ.

<a id="quality"></a>
## 8. Quality and replacement

Net valid = gross − confirmed rejections; pending review is not deducted. Replacement requirement =
min(confirmed rejections, outstanding sample) and is **part of** the outstanding sample (Phase 1
definition), shown with "never delivered" = outstanding − replacement. Interval figures show
rejections confirmed and gross added, labelled as not an interval rejection rate. Reopened quota
requirements are every fall of a cell's count between observations. Vendor attribution only where
vendors report their own rejections. No respondent IDs or rejection reasons are held.

<a id="forecast"></a>
## 9. Explainable delivery forecast

States: BASELINE, NO_HISTORY, INSUFFICIENT_HISTORY, STALE_DATA, SOFT_LAUNCH, COMPLETED,
DEADLINE_PASSED, TARGET_MET. The baseline is the Phase 1 constant-pace projection (72-hour window,
pre-full-launch observations excluded): `raw = floor(net + pace × remaining days)`, floored at 0
(`boundedAtZero` says when a negative pace hit the floor; the negative pace itself is kept as
observed), `targetCappedAttainment = min(raw, target)`, shortfall and excess. Vendor capacity is never
part of it. Hard-quota feasibility is reported separately (ALL_PROJECTED_MET, SOME_PROJECTED_SHORT,
NOT_ESTABLISHED, NO_HARD_QUOTAS): covering the total does not prove the hard quotas. Evidence
availability (SUFFICIENT, LIMITED, INSUFFICIENT, with reasons such as stale data or irregular
intervals) replaces any confidence probability. The `explanation` lists each step with its numbers.

<a id="recovery"></a>
## 10. Recovery engine

Read-only simulation. Nothing changes a deadline, quota target, CPI, allocation, commitment or
external system. Every result carries `simulationOnly: true`, `appliedChanges: []` and the notice
"Simulation only. No operational changes have been applied."

**Actions**: `USE_COMMITMENT` (a recorded commitment of this project, optional `completes`),
`REQUEST_ADDITIONAL` (a vendor already represented in the data, allocated or not; completes, optional
cell, CPI, currency, basis, delivery date), `EXTEND_DEADLINE` (hours, hypothetical),
`RELAX_QUOTA` (a hard cell's lower target, hypothetical). Plus optional `availableBudget` with
`budgetCurrency` and `expectedRevision`.

**Validation (refused)**: unknown fields, negative or fractional counts, duplicate commitment use, a
commitment of another project, an unknown vendor or cell, more than one extension, a relaxation that
does not lower a hard target, a budget without its currency.

**Confirmation and incrementality are separate.** A commitment's `capacityBasis` says how its
capacity relates to the baseline (normal fieldwork) delivery, which the constant-pace baseline
already projects:

| Basis | Meaning | In the simulation |
|---|---|---|
| `INCREMENTAL` | Explicitly additional to normal delivery | Confirmed → confirmed figure; unconfirmed → conditional figure |
| `INCLUDED_IN_BASELINE` | Already part of normal delivery (for example a vendor confirming it will finish its remaining allocation) | Never added, whatever its status: `CAPACITY_ALREADY_IN_BASELINE` (information) explains why, so it is not counted twice |
| `UNKNOWN`, or not declared | Relationship to the baseline unknown | Conditional figure only, as the explicit assumption `INCREMENTALITY_UNKNOWN`; never the confirmed figure |

**Evidence tiers**: CONFIRMED (confirmed status, `INCREMENTAL`, stated amount, a future delivery date
by the scenario deadline), CONDITIONAL (unconfirmed incremental, confirmed without a date,
incrementality unknown, any request), NOT_COUNTED (declined, unknown capacity, already in the
baseline, overdue, delivery after the scenario deadline, or no time left before it).

**Timing.** A commitment whose promised date is at or before the reference time is `OVERDUE`
(`COMMITMENT_OVERDUE`): it is not future capacity, because it may already be in the observed counts
or may not come, and it needs reconfirmation with a new future date. This is distinct from
`DELIVERY_AFTER_DEADLINE` (promised after the scenario deadline). A scenario request dated in the past
is not counted either (`DELIVERY_DATE_IN_PAST`). When the scenario deadline is not after the
reference time (an expired deadline without a hypothetical extension), no further delivery of any kind
is counted (`NO_TIME_BEFORE_DEADLINE`) and the baseline is the current net valid figure.

**Overlap.** Capacity is additive only where distinct respondents are established: across different
vendors (each complete comes from one vendor), and across different cells of one mutually exclusive
quota group. A unique commitment ID does not establish distinct capacity. Within one vendor,
project-level capacity, several project-level commitments, several commitments for the same cell,
cells of different (overlapping) quota groups and cells of a group not declared mutually exclusive
may describe the same respondents. The confirmed figure then counts only the largest set known to be
additive; the conditional figure counts everything on the explicitly stated assumption that nothing
overlaps (`OVERLAP_UNCERTAIN`). For a cell, one vendor's several commitments count as its largest one.
Each cell keeps its own evidence, but when one vendor's confirmed capacity is needed in cells of two
or more groups, joint coverage is not established: the quota status becomes conditional
(`QUOTA_CAPACITY_OVERLAP`) and the outcome lists `NON_OVERLAP_EVIDENCE`. No optimisation solver is
used. A request above recorded capacity counts only the recorded amount and
is a `CAPACITY_EXCEEDED` violation.

**Formulas**:

```
baseline(D)          = floor(net + exactPace × days to scenario deadline D), ≥ 0   (Phase 1 projection)
confirmed additional = Σ over vendors of the vendor's largest additive set of counted CONFIRMED
                       (confirmed AND incremental) completes: max(largest project-level commitment,
                       for each quota group: Σ over its cells of the largest commitment per cell if the
                       group is mutually exclusive, else the largest single cell commitment)
conditional additional = Σ all counted completes
scenario (confirmed) = baseline + confirmed additional;  scenario (conditional) = baseline + conditional
cell(D)              = floor(cell valid + cell pace × days) + cell-level capacity only
                       (confirmed: Σ over vendors of each vendor's largest commitment for the cell)
cost (VALID_COMPLETE)= completes × CPI
cost (GROSS_COMPLETE)= ceil(completes / (1 − r)) × CPI, r = the vendor's observed rejection rate on
                       this project (stated as an assumption); unknown when r is not observed
```

Only `INCREMENTAL` commitments are added as incremental delivery. Requests entered in the scenario
are incremental by the operator's assertion and are always conditional; a request to a vendor already
delivering on the project adds the uncertainty `INCREMENTALITY_UNVERIFIED`.

**Outcomes**: aggregate status (TARGET_ALREADY_COVERED, BASELINE_SUFFICIENT, COVERED_BY_CONFIRMED,
COVERED_IF_CONDITIONS_MET, SHORTFALL_REMAINS, INDETERMINATE) and hard-quota status are reported
separately. Overall: FEASIBLE (confirmed incremental evidence covers the total and every hard cell,
with no hypothetical change, and any incremental cost is known to fit a stated budget),
FEASIBLE_PENDING_BUDGET (delivery covered as for FEASIBLE, but the cost is unknown or no budget was
given: a commercial constraint is unresolved, so it is not called fully feasible), FEASIBLE_IF_APPROVED (relies on a hypothetical extension or relaxation), CONDITIONAL (relies on
unconfirmed capacity), INFEASIBLE (short even with every counted addition), INDETERMINATE (no
baseline, a hard cell not projectable, or joint feasibility of hard marginal groups not
established), CONSTRAINT_VIOLATION (a blocking issue: capacity exceeded, declined commitment,
delivery after deadline, over budget, budget currency mismatch), NOT_APPLICABLE (closed fieldwork).
A relaxation never changes the project target, and the result also states whether the relaxed cell
would meet its **current** target.

**Conditions** (`outcome.conditions`) list every condition still outstanding before a plan could be
called feasible, together: `CLIENT_APPROVAL` (hypothetical extension or relaxation),
`BUDGET_CONFIRMATION` (cost unknown or no sufficient budget given), `CAPACITY_CONFIRMATION`
(unconfirmed or not-known-incremental capacity) and `NON_OVERLAP_EVIDENCE`. The UI lists them all and
labels a plan needing both client approval and budget confirmation "Feasible only with client approval
and budget confirmation", so client approval alone never reads as sufficient.

**Cost and budget**: KNOWN, PARTIAL (known subtotal is a lower bound), UNKNOWN, MIXED_CURRENCY (not
added) or NONE. Budget: NOT_PROVIDED (unknown, not unlimited), WITHIN_BUDGET, OVER_BUDGET (also when
the known part alone exceeds it), NOT_ASSESSABLE. Approvals listed: CLIENT (extension, relaxation),
COMMERCIAL (incremental cost, additional supplier), VENDOR (written confirmation of conditional
capacity).

**Candidates** (`getRecoveryOptions`), in fixed order and only when the evidence supports them, never
twice with the same actions: BASELINE; CONFIRMED_CAPACITY; LOWEST_KNOWN_COST (greedy heuristic:
cheapest known cost per valid complete first, only up to each projected gap; not proven optimal);
HIGHEST_SUPPORTED_DELIVERY (conditional); DEADLINE_EXTENSION (shortest whole-day extension that
closes the remaining gap at the observed pace, ≤ 14 days); then ESCALATION_REQUIRED or DATA_REQUIRED
when none of them closes the gap.

**Worked example (QP-2602, reference time 3 Dec 2026 09:00 UTC, final 0.3.1 figures)**: net valid 475 of 800; pace
121 net valid over 72 h = 40.3/day; 56 h (2.33 days) to the deadline; baseline 475 + 40.33 × 2.33 =
569.1 → 569, shortfall 231. CM-2602-01 (confirmed, +120, EUR 4.10 per valid complete) → 689, 111
short, EUR 492.00. Adding CM-2602-02 (unconfirmed, +80, EUR 4.60 per gross complete; SampleHarbor's
observed rejection rate 3.9% → 84 gross) → 769 conditional, 31 short, EUR 878.40 in total: INFEASIBLE.
CM-2602-01 plus a hypothetical 72-hour extension → baseline 475 + 40.33 × 5.33 = 690, + 120 = 810:
FEASIBLE_IF_APPROVED with conditions CLIENT_APPROVAL **and** BUDGET_CONFIRMATION (EUR 492.00 with no
budget given), shown as "Feasible only with client approval and budget confirmation". With an
available budget of EUR 600 only CLIENT_APPROVAL remains. Both commitments are recorded as `INCREMENTAL`; QP-2602 has no
hard quotas, so the aggregate result is the whole result. Reviewed against the severity policy: no
scenario here is labelled fully feasible, because each relies on unconfirmed capacity, a
hypothetical extension or an unconfirmed budget.

<a id="scenarios"></a>
## 11. Synthetic demonstration scenarios

The eight projects and 52 snapshots of Phase 1 are unchanged (no snapshot, traffic or vendor figure
changed). Phase 2 added QP-2605's interlocked Gender × Age quota (46 quota observations in total with
the next item) and QP-2608's closing age quota, and declared CPI billing bases.

| Scenario | Where |
|---|---|
| Healthy, projection above target (raw vs capped) | QP-2601 |
| Deadline risk, recovery infeasible on recorded capacity, feasible only with a hypothetical extension | QP-2602 |
| Confirmed, unconfirmed and unknown capacity; gross-complete CPI basis | QP-2602 |
| Additional supplier already represented in the data | QP-2602 with VN-102 |
| Declining incidence | QP-2603 |
| Critical hard marginal cell (55+); aggregate covered but hard quota projected short; recovery feasible with a confirmed cell commitment; marginal groups without intersection data | QP-2604 |
| Critical interlocked imbalance (Male 18-44); reopened requirements after a quality review; vendor quality issue; escalation required | QP-2605 |
| Stale and missing observations; recovery indeterminate | QP-2606 |
| Soft launch review; LOI 63% above expected | QP-2607 |
| Target covered (512 of 500) but a hard cell (18-34) closed 12 short | QP-2608 |
| Confirmed capacity already in normal delivery (never added) | QP-2605, CM-2605-01 |
| Incrementality unknown (conditional only) | QP-2604, CM-2604-02 |
| Covered but budget not confirmed, then fully feasible with a stated budget | QP-2604 with CM-2604-01, without and with an INR 9,000 budget |
| Recovery exceeding capacity or budget | entered in the simulator (for example 150 from CM-2602-01; a EUR 400 budget) |

Budgets are scenario inputs: the project `budget` field states no spend-to-date, so no "budget
remaining" is invented from it.

**The demo workspace** was refreshed to this seed on 3 December 2026 with the product owner's
authorisation (`npm run demo:reset -- --confirm`) after checking that it held only the unchanged
Phase 1 seed (revision 0, no audit events, every record sourced from the seed). The previous file was
backed up first (`fieldwork.backup-2026-12-03T18-17-35-233Z.json`, byte-identical to it). Operator
access, keys and the session secret in `.quotapilot/` were not touched.

<a id="phase-3"></a>
## 12. Phase 3 integration requirements

Requirements recorded at Phase 2 acceptance (3 December 2026). Not implemented in Phase 2.

- **Explicit allowlist of approved read-only MCP tools.** The Gateway publishes all 27 public methods,
  including the 3 preview methods and the 5 methods that change data. The model must not be given the
  whole inventory: only an allowlist, for example the 8 analytical tools and the read methods
  `getServiceHealth`, `getPortfolioOverview`, `listProjects`, `getProjectDetails`,
  `getProjectSnapshots`, `getProjectPerformance`, `getProjectVendors` and `getAuditTrail`.
- **Mutation tools, signing material, operator access and grants stay outside the agent's control.**
  The agent never holds a grant, the signing key, the session secret or the access code.
- **A human-approved recovery action is recorded only through the trusted application server**,
  behind the existing operator sign-in, CSRF, preview binding, grant and audit design.
- **Backend-atomic expected-revision enforcement** (the write method takes the expected revision and
  refuses inside the store's writer lock).
- **Execution-time expiry validation** of an approval that waits before it is executed.
- **Persistent replay protection** for recovery approvals, beyond one web server process.
- **Approval bound to a unique store generation**, not only its revision.
- **Evidence references, audit history and explicit human decisions are preserved**: the approval
  records the scenario, the evidence IDs it cited, the person who decided and when.
- The agent quotes `code`, `basis` and `evidence` from findings, keeps hypotheses labelled as such,
  and never presents an illustrative projection as a forecast.

<a id="limitations"></a>
## 13. Limitations

- Data is entered or imported: nothing is real-time. Projections are illustrative constant-pace
  estimates, not predictions; no probability is given.
- Cell pace uses only quota observations; cells observed rarely are often NOT_PROJECTED.
- The greedy candidate is a heuristic. Overlap between a vendor's project- and cell-level capacity
  is handled conservatively, not resolved.
- Time-zone rules cover 165 listed zones for 2025-2028 only (see below).
- The demo dataset keeps the identifier `quotapilot-synthetic-phase1`; its contents are the Phase 2 seed.
- Recovery simulation is per project; there is no portfolio-level capacity allocation.
- Overlap handling is conservative: without a way to record that commitments are distinct
  respondents, a vendor's overlapping commitments are never added in the confirmed figure, which can
  understate genuinely separate capacity. Different vendors are treated as additive.
- An overdue commitment is never counted, even if the vendor still intends to deliver: it has to be
  reconfirmed with a new date first.

<a id="decisions"></a>
## 14. Approved business decisions (3 December 2026)

Recorded when Phase 2 was provisionally accepted.

1. **Budget policy.** The recovery budget is the available recovery budget supplied manually in the
   scenario. The project `budget` field is the overall budget, not the remaining available budget, so
   no remaining budget is derived from it. An unknown budget stays unknown. No financial accounting
   system is built.
2. **Vendor commitment semantics.** A vendor's remaining delivery commitment is not automatically
   additional to the baseline projection. Confirmation and incrementality are separate: only
   explicitly incremental capacity is added to the confirmed projection; capacity already represented
   in normal delivery is never added; unknown incrementality is at most an explicitly conditional
   assumption. Existing commitments without a declared basis are not reinterpreted as incremental.
   Implemented as `capacityBasis` (section 10).
3. **Severity and feasibility.** Overall project risk (the Phase 1 classification) and individual
   issue severity stay separate. Aggregate sample risk and mandatory (hard) quota risk are shown
   separately: the forecast's `deliveryOutlook` never establishes delivery from the total alone when a
   hard quota is projected short or cannot be established; a critical mandatory quota cell is named in
   the project overview's outlook and flagged in the monitoring table. No scenario is labelled fully
   feasible while a material quota, capacity or budget constraint is unresolved
   (`FEASIBLE_PENDING_BUDGET`, `CONDITIONAL`, `INDETERMINATE`, `FEASIBLE_IF_APPROVED`).
4. **Time zones.** The existing solution is retained, with explicit failure outside its scope.
5. **Phase 3 AI access** as listed in section 12.

<a id="timezones"></a>
## 15. Time-zone rules: scope, validation and maintenance

- **Why**: the Gateway's embedded Node.js has no `Intl` time-zone data, so offsets are computed from a
  rule table in `services/fieldwork/src/tzrules.js` rather than by the runtime.
- **Supported zones (165)**: UTC, Etc/UTC, Etc/GMT; European zones on the EU rule (WET/GMT, CET, EET
  families, including Europe/London, Dublin, Lisbon, Berlin, Paris, Madrid, Rome, Amsterdam, Athens,
  Helsinki, Kyiv); fixed-offset zones in Europe, Africa, Asia, Latin America and the Pacific (for
  example Europe/Istanbul, Europe/Moscow, Asia/Dubai, Asia/Kolkata, Asia/Kathmandu, Asia/Shanghai,
  Asia/Tokyo, America/Sao_Paulo, America/Mexico_City, Africa/Johannesburg); North American zones on
  the US rule (America/New_York, Chicago, Denver, Los_Angeles, Toronto, Halifax, St_Johns and
  others); Australia/Sydney, Melbourne, Hobart, Adelaide on the AU rule and Brisbane, Perth, Darwin
  fixed; Pacific/Auckland on the NZ rule. The exact list is the `ZONES` table.
- **Supported dates**: instants from 2025-01-01T00:00Z (inclusive) to 2029-01-01T00:00Z (exclusive).
- **Validation**: unit tests compare every listed zone with the full ICU data of the test runtime at
  roughly 4,900 instants per zone and one minute either side of every daylight-saving transition from
  2025 to 2028, and check 23- and 25-hour days and local midnight for half- and quarter-hour offsets.
- **Explicit failure**: a zone that is accepted for registration but not listed, or an instant
  outside the range, raises `TimezoneRangeError` internally; calendar-day reporting then returns
  `supported: false` with `TIMEZONE_RULES_NOT_AVAILABLE` or `DATE_OUTSIDE_SUPPORTED_RANGE` and shows
  interval changes instead, and local dates are `null`. No UTC or guessed offset is ever used.
  Pace and deadlines never depend on these rules (elapsed UTC time).
- **Not universal**: zones whose rules change inside the range (America/Vancouver and
  America/Edmonton in November 2026) and complex zones (for example Africa/Casablanca, Africa/Cairo,
  Asia/Jerusalem, America/Santiago) are deliberately excluded.
- **Maintenance**: when the IANA database changes a listed zone's rules, or the range is extended,
  update `ZONES` or the rule functions and the range constants, then run the unit tests, which fail
  on any disagreement with ICU. The ICU data of the test runtime is the reference, so keep Node.js
  current.
