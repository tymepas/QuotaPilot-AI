# Product requirements

## Product

**QuotaPilot AI: Intelligent Market Research Fieldwork Operations Copilot.**
*Monitor. Analyse. Anticipate. Recover. Deliver.*

A platform-independent decision-support layer for the fieldwork phase of quantitative market research.
It begins when a survey enters fieldwork and ends when the sample is delivered.

## Problem

A sample or fieldwork project manager runs many projects at once. For each one they must keep asking:
are we going to reach the target sample by the deadline, with the right quotas and acceptable quality?
Today that means opening each project in a survey or panel platform, exporting counts, working out
pace in a spreadsheet and judging risk by eye. Problems such as falling incidence, a lagging quota
cell, a batch of quality rejections, or data that quietly stopped updating are found late.

## Users

- **Primary:** sample-only and fieldwork project managers responsible for delivering completes on time.
- **Secondary:** fieldwork team leads who need a portfolio view; later, an AI copilot acting on the
  same backend through MCP.

## What QuotaPilot is not

- Not a survey scripting, hosting or launch tool. It never creates or launches a real survey.
- Not a panel or sample marketplace. It does not buy sample.
- Not a replacement for the survey platform's own reporting.
- "Register a project" means "start monitoring this fieldwork". The UI and documentation must never
  suggest that it creates or launches a survey.

## Modules (full vision)

| # | Module | Purpose | Status after Phase 1 |
|---|---|---|---|
| 1 | Command Centre | Portfolio view: what needs attention now | **Implemented**; Phase 2 adds operational KPIs with reporting coverage and a rule-based attention queue |
| 2 | Project Monitoring | One project's delivery, pace, risk and history; registration, snapshots, CSV import, soft launch review, stage changes | **Implemented**. Saving changes is gated behind verified network isolation and operator access, and was verified through a real Gateway |
| 3 | Survey Performance | Incidence, LOI, drop-out and quality trends | **Implemented in Phase 2** (project tab: traffic outcomes, incidence windows, LOI, intervals, local calendar days, checkpoints) |
| 4 | Quota Intelligence | Quota structure, lagging cells, feasibility | **Implemented in Phase 2** (cell pace and projection, hard/soft, matrix, joint feasibility, outstanding hard requirements) |
| 5 | Vendor Intelligence | Supplier delivery, quality and capacity | **Implemented in Phase 2** (project comparison with denominators and coverage; portfolio vendor overview) |
| 6 | Recovery Engine | Options to recover a project at risk | **Implemented in Phase 2** as a read-only deterministic simulator with candidate scenarios; recording approved actions is Phase 3 |
| 7 | AI Fieldwork Copilot | Natural-language questions and actions over MCP tools | **Implemented in Phase 3** (`/copilot`): one agent on the OpenAI Agents SDK, ten read-only native MCP tools out of 32, evidence-grounded findings, recovery options from the deterministic simulator. It asks and proposes; it cannot change data. Mock mode by default; no model has been called and live-model quality is unverified. See [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md) |
| 8 | Communication and Action Centre | Draft client and vendor updates, action log | **Implemented in Phase 3**: editable drafts that are never sent (in the copilot), and human-approved internal recovery actions with a tracking view (`/actions`). An action is an internal record; external decisions stay pending |

## Phase 0 requirements and their status

| Requirement | Status |
|---|---|
| Portfolio KPIs: active projects, total target, net valid completes, outstanding sample, completion, projects needing attention | Implemented, tested |
| Risk distribution across the portfolio | Implemented, tested |
| Prioritised project table (risk level, then nearest deadline) | Implemented, tested |
| Project detail: observed delivery, required and observed pace, baseline projection, every risk reason | Implemented, tested |
| Delivery trend from real snapshots, including falls in net valid completes | Implemented, tested |
| Data freshness per project and for the portfolio | Implemented, tested |
| Loading, empty, not-found and backend-unavailable states; no fabricated figures on failure | Implemented, tested |
| Genuine connectivity indicator (real Graft call and MCP discovery) | Implemented, tested |
| Six read-only backend methods, available as Graft methods and MCP tools | Implemented, tested |
| Deterministic synthetic dataset covering eight scenarios | Implemented, tested |
| Responsive layout, desktop and mobile | Implemented, tested |

## Principles

1. **One source of truth for numbers.** The backend calculates; the UI displays.
2. **Unknown is not zero.** Missing data is shown as unknown and lowers confidence, never risk.
3. **Transparent rules, not an opaque score.** Every risk level lists the rules that fired.
4. **Observed and projected are different things.** They are labelled separately everywhere.
5. **No causal claims from correlation.** The product reports what it sees ("recent incidence is 50% of
   expected") and does not assert why.
6. **Configurable policies, not industry standards.** The business policies were approved by the
   product owner on 3 December 2026 as product defaults; thresholds stay provisional and can be
   overridden per project (see [BUSINESS_RULES.md](BUSINESS_RULES.md)).

## Phase 1 requirements and their status

The full record, with evidence and what could not be run, is in
[DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).

| Requirement | Status |
|---|---|
| Gateway network exposure check; changes enabled only when isolation is verified | Implemented, tested. Verified as firewall configuration on this machine; no probe from a second device yet |
| Operator sign-in, CSRF protection and signed single-use grants for every change | Implemented, tested against the real Gateway and in the browser |
| Isolated test data and explicit clock modes (demo, test, operational) | Implemented, tested |
| Business policies: quality, incidence policies, freshness, over-delivery, quota groups, soft launch, vendors, data availability | Implemented, tested |
| Persistence with an audit trail | Implemented, tested, including across a real Gateway restart and with concurrent writers. The trail is local and not externally anchored |
| Project registration, snapshot recording and correction, soft launch review, stage change | Implemented, tested end to end through the real Gateway and the browser |
| CSV import from five templates, with row-level errors and duplicate protection | Implemented, tested end to end. A repeated file saves nothing and is recorded as a replay |
| Web forms with preview and confirm, workspace and clock indicator, change history | Implemented, tested in the browser, confirm included |
| Strict input: unknown fields and CSV columns are refused by name; unknown values are never taken as zero | Implemented, tested |

## Remaining roadmap

Revised by the product owner on 3 December 2026. Nothing in these phases is implemented.

| Phase | Scope |
|---|---|
| 2 | Advanced dashboard, survey performance trends, quota intelligence, vendor analytics, delivery risk forecasting and deterministic recovery simulation |
| 3 | AI Fieldwork Copilot using the OpenAI Agents SDK and the native GraftCode MCP tools: grounded recommendations, communication drafts, human-approved recovery actions and operational tracking |
| 4 | Final UI refinement, automated regression testing, security review, documentation, demonstration and hackathon submission readiness |

## Out of scope so far

Roles and per-project permissions (there is one operator), real platform integrations, recovery
recommendations, any AI model call, a database, deployment.

## Success criteria for the hackathon demo

- A judge can see within a minute which projects are at risk and why.
- Every figure on screen can be traced to a backend method and a documented rule.
- The same backend methods are callable by an MCP client with no extra code.
- Stopping the Gateway produces an honest error state, not stale or invented numbers.
