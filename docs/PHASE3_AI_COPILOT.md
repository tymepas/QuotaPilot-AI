# Phase 3: AI Fieldwork Copilot and human-approved recovery actions

Status on 4 December 2026: **implemented, tested and merged into `main`** through pull request 3
(implementation commit `5c9156e`, merge commit `53f983c`; the merged tree `c95cbff` is identical to
the verified implementation tree). **Not deployed.** (After Phase 4, two authorised live runs of L01
were rejected by validation, and the recovery-option contract was changed; see "Live evaluation L01"
and "Authoritative simulation output" in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).
This document is otherwise kept as written for Phase 3.) No paid model call had been made: every result
below comes from mock mode. **Live-model quality is unverified** until the product owner approves
and runs a live evaluation (section 15; the Phase 4 revision of the smoke-test proposal is in
[HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 3).

Contents: [1 What it is](#1-what-it-is) · [2 Architecture](#2-architecture) ·
[3 Dependencies](#3-dependencies) · [4 Execution modes](#4-execution-modes) ·
[5 Tools](#5-native-mcp-and-the-tool-allowlist) · [6 Tool execution](#6-tool-execution-lifecycle) ·
[7 Evidence](#7-evidence) · [8 Output validation](#8-structured-output-and-its-validation) ·
[9 Recovery](#9-recovery-recommendations) · [10 Prompt injection](#10-prompt-injection-and-untrusted-text) ·
[11 Limits](#11-execution-limits-and-usage-control) · [12 Drafts](#12-communication-drafts) ·
[13 Approval](#13-human-approval-and-internal-recovery-actions) · [14 Evaluation](#14-evaluation) ·
[15 Live activation](#15-live-activation) · [16 Verification](#16-verification-evidence) ·
[17 Limitations](#17-known-limitations)

## 1. What it is

The copilot answers questions about delivery risk, for the portfolio or for one project, from the
fieldwork tools' evidence. It shows the evidence behind every finding, evaluates recovery scenarios
with the deterministic simulator, prepares communication drafts, and can **propose** an internal
follow-up. A signed-in operator may review a proposal and record it as an **internal recovery
action**, which is then tracked.

It does not act. It cannot change data, send a message, contact a vendor, deploy sample, extend a
deadline, relax a quota or approve spend, and it never says that any of these happened. A recorded
action is a tracking record: it changes no fieldwork figure, and the external decisions it waits for
stay `PENDING`.

## 2. Architecture

```
browser ──▶ trusted web server ──▶ OpenAI Agents SDK runner ──▶ invocation guard ──▶ native GraftCode MCP ──▶ deterministic backend
            (Next.js, 127.0.0.1)    web/lib/copilot/engine.ts     guard.ts            Gateway :81/mcp          FieldworkService (reads only)

browser ──▶ trusted web server ─────────────────────────────────▶ generated Graft client ──▶ FieldworkOperations (grant + approval)
            operator session, CSRF, review token                   Gateway :80/ws            recordRecoveryAction, updateRecoveryActionStatus
```

Two separate paths. The **investigation path** (top) is read-only and is the only one a model
touches. The **change path** (bottom) is the Phase 1 trusted path, extended with an approval; no
model, tool or prompt is on it.

| Piece | File | Role |
|---|---|---|
| Tool allowlist | `web/lib/copilot/tools.ts` | The ten read-only tools a model may use; why every other tool is denied |
| MCP session | `web/lib/copilot/mcp.ts` | SDK `MCPServerStreamableHttp` to the fixed local Gateway, with the SDK static tool filter |
| Invocation guard | `web/lib/copilot/guard.ts` | Re-checks every call; validates arguments, scope and limits; records the call; extracts evidence |
| Evidence | `web/lib/copilot/evidence.ts` | Turns a tool result into referenced evidence items (the application issues the references) |
| Engine | `web/lib/copilot/engine.ts` | Runs one investigation through the SDK runner; mock and live differ only in the model |
| Mock | `web/lib/copilot/mock.ts` | Deterministic planner and composer; implements the SDK's `Model` interface |
| Validation | `web/lib/copilot/validate.ts` | Accepts or rejects a draft against the investigation's evidence |
| Drafts | `web/lib/copilot/drafts.ts` | Template communication drafts from validated evidence |
| Proposals | `web/lib/copilot/proposals.ts` | Builds the backend proposal from the server's own investigation record |
| Register | `web/lib/server/investigations.ts` | In-memory investigations of this server process; live usage control |
| Approval token | `web/lib/server/approvals.ts` | Binds the operator's review to the confirmation |
| Server actions | `web/app/copilot/actions.ts` | Start and progress (read); review, confirm, status change (operator only) |
| Backend | `services/fieldwork/src/actions.js` | Proposal validation, approval checks under the writer lock, action records |

A single agent. No multi-agent system, vector store, RAG pipeline, Python service, Redis, Docker,
external email or ticketing integration was introduced.

## 3. Dependencies

| Package | Version | Note |
|---|---|---|
| `@openai/agents` | 0.23.1 (exact) | Official JavaScript/TypeScript Agents SDK. Peer `zod ^4` (installed 4.6.7). Brings `openai ^7.56` and `@openai/agents-core`, `-openai`, `-realtime` 0.23.1 |
| Backend `quotapilot-fieldwork` | 0.4.0 | Was 0.3.2: three read methods and two mutations added |
| Generated client `@graft/npm-quotapilot-fieldwork` | 0.4.0 | Synchronised with `npm run graft:sync` after the Gateway restart |
| Next.js / React / TypeScript / Node | 16.5.0 / 19.3.1 / 6.0 / 22+ (24.20 here) | Unchanged |

SDK APIs used, each checked against the installed type definitions (the documentation pages did not
state every signature): `Agent`, `Runner` (`tracingDisabled`, `traceIncludeSensitiveData`,
`modelProvider`), `run` options `maxTurns` and `signal`, `tool()` with a Zod `parameters` schema,
`MCPServerStreamableHttp`, `createMCPToolStaticFilter`, `getAllMcpTools`, `OpenAIProvider({ apiKey })`,
`setTracingDisabled`, the `Model` interface (`getResponse`, `getStreamedResponse`), `Usage`,
`MaxTurnsExceededError`, `ModelBehaviorError`. The SDK packages are in `serverExternalPackages`
(`web/next.config.ts`): they run on the server only and are in no browser bundle.

### The `tar` advisory (reviewed and remediated on 4 December 2026)

Installing the SDK brought `tar` 7.5.22, and `npm audit` reported 5 high-severity findings: `tar`
itself and the four SDK packages that depend on it.

| | |
|---|---|
| Path | `quotapilot-web` → `@openai/agents@0.23.1` → `@openai/agents-core@0.23.1` → `tar@7.5.22` (also reached through `@openai/agents-openai` and `@openai/agents-realtime`, which depend on the same `agents-core`). The SDK pins the version exactly |
| Kind | A production dependency (`npm audit --omit=dev` reports it too) |
| Advisories | 20 against `tar` 7.5.22, 19 high and 1 moderate: symlink and path containment bypasses during **extraction** (GHSA-mhqm-9wj8-w7r4, GHSA-jmj2-9c5q-vw73, GHSA-hqgx-p3r3-2cfg, GHSA-gvrf-jx37-rjv5, GHSA-6wwr-g865-f46r, GHSA-4pf9-5fpx-xmr6, GHSA-3wwj-8j6r-q339), PAX header **parsing** flaws (GHSA-rgjp-p5j7-w36x, GHSA-qv2w-fc3h-pm27, GHSA-p96f-8xj2-g85p, GHSA-mpg7-vg3p-wc3m, GHSA-ffhw-4r4q-5cwv, GHSA-wpwg-r92p-fjjh, GHSA-ph3c-p786-j4rp), and denial of service while extracting or decompressing (GHSA-25mm-r35j-6hgm, GHSA-98v3-7xjr-fg83, GHSA-7c32-79xj-j3jp, GHSA-72fp-85cc-g945, GHSA-xm6h-2993-3ch9, GHSA-9hmx-4f52-v64x). All concern reading or unpacking an archive an attacker supplied |
| Affected | `tar` <= 8.0.1 (per advisory: most `< 8.0.0`, one `< 8.0.2`, one `< 7.5.24`) |
| Patched | `tar` 8.0.2 and later. No release of the SDK ships it: 0.23.1 is the latest and pins 7.5.22. `npm audit fix --force` would downgrade the SDK to 0.21.0; that was not done |
| Reachability | **Not reachable.** One SDK file imports `tar`: `@openai/agents-core/dist/sandbox/sandboxes/docker.js`, the Docker sandbox client, reached only through the `@openai/agents-core/sandbox/local` entry point. It uses `tar.Header` and `tar.Pax` to **write** headers for files it sends into a container; it extracts and parses nothing. The application imports neither that entry point nor `tar`, uses no sandbox, and no investigation, MCP call or tool handles an archive |
| Evidence | Loading `@openai/agents` and constructing every SDK object the application uses loads **0** `tar` modules; `tar` is loaded only when the sandbox entry point is required deliberately. No source file names `tar` or the sandbox entry point; the production build's server output does not reference it. Kept as a test: `tests/unit/dependency-surface.test.ts` |
| Remediation | An npm **override** in the root `package.json`: `"overrides": { "@openai/agents-core": { "tar": "8.1.2" } }`. Narrow (one package, for one dependent), non-breaking for this project, and the SDK version is unchanged. `npm audit` and `npm audit --omit=dev` now report **0 vulnerabilities**. The lockfile change is `tar` 7.5.22 → 8.1.2 and the removal of `tar` 7's own dependencies (`@isaacs/fs-minipass`, `chownr`, `minipass`, `minizlib`, `yallist`); nothing else moved |
| Compatibility | `tar` 8 needs Node 22 or later, which is this project's minimum. The SDK module that uses it still loads, and the exact API it calls (`Header.encode`, `header.block`, `Pax.encode`, for file, long-path and symlink entries) works and round-trips; asserted in the same test file. The full verification passed with the override in place |
| Residual risk | The SDK's Docker sandbox would run with a `tar` major version its authors did not test. This project does not use that feature. Remove the override when an SDK release pins a patched `tar` |

## 4. Execution modes

`AI_MODE` is read by the web server only. `mock` is the default.

| | Mock (`AI_MODE=mock`, default) | Live (`AI_MODE=openai`) |
|---|---|---|
| Model | None. A deterministic planner and composer (`mock.ts`) stand in for it behind the same SDK runner | The model named in `OPENAI_MODEL`; no identifier is assumed and none is substituted |
| Tools | The same ten native MCP tools, really called | The same |
| Guard, limits, validation, response | The same code | The same code |
| Cost | None. No HTTP request leaves the process except to the local Gateway | Each investigation is a paid request (several model turns) |
| Who may run | Anyone who can open the dashboard (reads are open) | A signed-in operator only |
| Label in the UI | "Mock mode": no language model was called; not model reasoning | "Live AI mode · model" |

Mock mode is not a simulation of a model's intelligence. It maps the question to a fixed plan by
keyword, calls the tools, and fills fixed templates from their results. It exists so that the tool
boundary, the evidence, the validation and the approval workflow are real and testable without a
paid call. It never fabricates a tool call: the activity log is the application's own record.

Live mode runs only when the web server's environment has **all** of `AI_MODE=openai`,
`OPENAI_MODEL`, `OPENAI_API_KEY` and `AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS`. Anything missing
is a clear failure (`AI_LIVE_NOT_CONFIGURED`); nothing runs and **mock is never substituted**. A key
in the environment does not switch modes by itself. Agents SDK tracing, which would export run data
to OpenAI, is disabled for the process (`setTracingDisabled(true)`) and again on every runner.

## 5. Native MCP and the tool allowlist

The Gateway publishes **32** native MCP tools (backend 0.4.0):

| Class | Count | Tools |
|---|---|---|
| Read | 21 | `getServiceHealth`, `getPortfolioOverview`, `listProjects`, `getProjectDetails`, `getProjectSnapshots`, `getProjectPerformance`, `getProjectVendors`, `getAuditTrail`, `getRegistrationOptions`, `listImportTemplates`, `getImportTemplate`, `getPortfolioIntelligence`, `getSurveyPerformance`, `getQuotaIntelligence`, `getVendorIntelligence`, `getQualityIntelligence`, `getDeliveryForecast`, `getRecoveryOptions`, `simulateRecoveryScenario`, `listRecoveryActions`, `getRecoveryAction` |
| Preview | 4 | `previewProjectRegistration`, `previewSnapshot`, `previewCsvImport`, `previewRecoveryAction` |
| Mutation | 7 | `registerProject`, `recordSnapshot`, `importCsv`, `recordSoftLaunchReview`, `updateFieldworkStage`, `recordRecoveryAction`, `updateRecoveryActionStatus` |

**The AI allowlist: ten read-only tools** (`AI_TOOL_NAMES`):

`getPortfolioIntelligence`, `getVendorIntelligence`, `getProjectDetails`, `getProjectPerformance`,
`getSurveyPerformance`, `getQuotaIntelligence`, `getQualityIntelligence`, `getDeliveryForecast`,
`getRecoveryOptions`, `simulateRecoveryScenario`.

Withheld: every mutation, every preview, and eleven reads the copilot does not need (among them the
audit trail, which carries operator identities, and the service health, which carries process detail).

Three independent layers, none of which relies on a prompt:

1. **SDK filter.** The MCP server object is created with `createMCPToolStaticFilter({ allowed })`, so
   the SDK's own tool discovery returns only allowlisted tools.
2. **Offer.** The engine offers a model only names that are both in that result and in the allowlist.
   A model that asks for anything else is stopped by the runner (`INVALID_MODEL_OUTPUT`).
3. **Invocation.** The guard checks the name against the static allowlist again on every call,
   whatever was offered, and records a refusal (`MUTATION_TOOL`, `PREVIEW_TOOL`,
   `READ_TOOL_NOT_ALLOWLISTED`, `UNKNOWN_TOOL`) without calling the Gateway.

Deny by default: a tool that appears or is renamed later is `UNKNOWN`, is reported in the inventory
and is not exposed; a missing allowlisted tool is never substituted. The endpoint is fixed server
configuration (`QUOTAPILOT_MCP_URL`) and must be a loopback address; a model, a tool result or a
browser cannot name another server. No allowlisted tool has a parameter for a grant, key, token,
URL or host, and extra arguments are refused. A model never receives the operator access code, the
session secret, the grant signing key, a grant, an approval token, the GraftCode project key, the
OpenAI key or a file path: none of them is in a prompt, a tool or a tool result.

Behind all of this the backend still refuses every mutation without a signed operator grant, for any
caller (Phase 1).

## 6. Tool execution lifecycle

For every call the guard (`InvestigationSession.invoke`):

1. checks the allowlist; 2. checks the limits (tool calls, investigation deadline); 3. validates the
arguments with a strict schema, including the content of a JSON-text argument (filters, scenario);
4. checks the scope: a project investigation reads its own project only; 5. reuses the result of an
identical earlier call of the same investigation instead of fetching it again (only while every call
has seen one store revision); 6. makes the native MCP call with its own timeout inside the
investigation's deadline; 7. refuses a response over 750 KB or without the backend's envelope;
8. extracts evidence; 9. returns a bounded text (at most 14 KB) of referenced evidence and compact
context.

Every call, including a refused one, becomes an application record: invocation ID, tool, sanitised
argument summary, start and completion time, duration, status, error code, project, store revision
and generation, reference time, evidence references, response size. The UI shows these records as the
activity log ("Retrieved project performance", "Simulated a recovery scenario (read-only)"). A model
does not write them, and no chain of thought is displayed or claimed.

A failed call returns `ok: false` with no evidence and the note that the failure says nothing about
the underlying figure. A simulation is pinned to the revision the investigation has been reading
(`expectedRevision`), so data that changes underneath is refused by the backend (`STALE_REVISION`)
instead of being mixed in. If calls of one investigation saw more than one revision or store
generation, the response says so, shows no recommendation from mixed data and blocks its proposals.
The MCP session is closed in a `finally` block, whatever happened.

## 7. Evidence

`evidence.ts` extracts, per tool, the figures a fieldwork manager would cite and the backend's own
rule-based findings. Nothing is calculated there. Each item carries:

`ref` (`E3.4`, or `E3.S1` for a backend finding) · invocation · tool · project · label · stable
metric key · value · unit · basis (`OBSERVED`, `RECORDED`, `CALCULATED`, `PROJECTION`, `HYPOTHESIS`,
`MISSING_DATA`) · definition (for example the incidence policy) · observation time · identifiers
(snapshot, observation, vendor, quota cell, commitment, candidate) · finding code and severity ·
store revision · reference time.

A value the backend reports as unknown stays `null` with basis `MISSING_DATA`. Stored free text is
cleaned (no control characters, single spaces, bounded length) and carried as data.

The **evidence explorer** in the UI lists every item of an investigation by call, highlights the
cited ones, shows value, kind, observation time, definition and identifiers, and links to the
analytical page the figures come from. No raw JSON is needed to read it.

## 8. Structured output and its validation

A model (or the mock) returns a bounded **draft**: summary, assessment, up to 10 findings (each with
basis, severity, evidence references and structured facts), next steps, up to 5 recovery options,
uncertainties, up to 4 proposed actions, up to 4 communication drafts, and an abstention flag. The
provider is given the structure without size keywords (`draftOutputType`); the bounded shape
(`draftSchema`) is enforced here.

`validateDraft` accepts a draft only if all of this holds; otherwise the whole draft is rejected:

| Check | Problem code |
|---|---|
| The bounded shape | `SCHEMA` |
| Every evidence reference exists in this investigation's evidence | `FABRICATED_EVIDENCE` |
| A structured fact equals the evidence item it cites | `NUMERIC_MISMATCH` |
| A number written in prose appears in the evidence (identifiers, timestamps and counts up to 12 aside) | `UNSUPPORTED_NUMBER` |
| Evidence belongs to the investigated project | `OUT_OF_SCOPE_EVIDENCE` |
| A finding cites evidence; an "observed" finding does not rest on projections only | `MISSING_EVIDENCE`, `UNSUPPORTED_CLAIM` |
| A recovery option rests on a successful simulation of this investigation | `SIMULATION_NOT_FOUND` |
| It repeats the simulation's status and condition codes (as written for Phase 3; replaced after the L01 live runs: the model no longer supplies them, and its explanation must not contradict them, see "Authoritative simulation output" in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md)) | `SIMULATION_MISMATCH` |
| It is not recommended beyond what the result supports | `UNCONDITIONAL_RECOMMENDATION` |
| No "guaranteed", "optimal", "approved", "sent", "extended" stated as fact | `UNSUPPORTED_CLAIM` |
| No feasibility claim, and no recommendation, on stale or insufficient data | `FEASIBILITY_WITHOUT_EVIDENCE` |
| A proposed action names only vendors, commitments, cells and volumes from the evidence, and a deadline or quota request rests on the simulation that contains it | `INVALID_PROPOSAL` |
| A model-written draft has no address, link, markup or promise | `DRAFT_CONSTRAINT` |

On a rejected draft, a model error, a turn limit or a timeout, the response is **evidence only**: the
application composes findings directly from the evidence it collected (validated like any draft),
with no recovery recommendation, no communication draft and no proposal, and it states the reason.
If there is no evidence at all (for example the Gateway is unreachable), the response is `FAILED`
with nothing asserted. The recovery option cards, the tool activity and the evidence are always
built by the application from tool results, never from model text. Model text is rendered by React
as plain text; no HTML is injected.

**Every simulation is shown.** A model chooses which options to discuss, but it cannot make a
simulated scenario's conditions and uncertainties disappear by leaving its card out. For each
successful simulation of the investigation that the draft did not list, the application adds the
card itself from the simulation result, with the most cautious stance that result allows and a
rationale saying that the copilot gave no assessment of it (`withEverySimulation`).

### What validation establishes, and what it does not

This is not hallucination prevention. It is a set of mechanical checks with different strengths.

| Part of a response | Checked how | Strength |
|---|---|---|
| Tool activity, evidence items and their references, data freshness, store revision | Produced by the application from tool results; a model writes none of it | Not model output at all |
| Recovery option cards: status, reasons, conditions, approvals, uncertainties, issues, figures, cost, budget, deadline | Copied by the application from the deterministic simulation; every simulation is shown | Not model output. A model contributes only the title, the stance and its rationale |
| The stance on an option | Must be consistent with the simulation: no unconditional recommendation on a conditional or uncertain result, none on an infeasible one, none on stale data | Machine-validated against a fixed rule table |
| Evidence references; the option's repeated status and condition codes; a proposal's vendor, commitment, quota cell, volume and simulation | Must exist in, or equal, this investigation's evidence | Machine-validated, exact |
| Structured facts of a finding (`evidenceRef`, `value`) | The value must equal the cited evidence item | Machine-validated, exact |
| Numbers written in prose | Each number must occur somewhere in the investigation's evidence (identifiers, timestamps and counts up to 12 aside) | A weak guard. It does not check that the number is attached to the right thing, or that the sentence uses it correctly |
| Claims that something is guaranteed, optimal, approved, sent or changed; feasibility asserted without a projection | English pattern list with a negation check | A heuristic. Paraphrases and other languages are not caught |
| Everything else a model writes in a summary, a finding's statement, a rationale, a next step or a draft: interpretation, causal language, emphasis, omissions | Not checked | **Unrestricted natural language.** It can be wrong while passing every check above |

So the response tells the operator which is which: figures and conditions sit on cards and in the
evidence explorer, each finding carries its basis and its evidence chips, and the banner says
whether a model wrote the prose. In mock mode the prose is a fixed template filled from evidence,
which is why the mock results are reliable and say nothing about a model's.

A rejected or invalid response cannot lead to an action: proposals exist only on a `COMPLETED`,
validated response; `buildProposalInput` refuses any other; the backend then validates the proposal
itself and re-simulates its scenario; and recording needs the operator's review token and grant.

The response (`InvestigationResponse` in `types.ts`) holds: investigation ID, scope, project,
question, execution mode and model, status, validation result, summary, operational assessment,
findings, next steps, recovery options, material uncertainties, outstanding conditions,
communication drafts, proposed actions, tool execution records, evidence, data freshness, store
revision and generation, reference time, tool inventory, limits and usage.

## 9. Recovery recommendations

The copilot uses the Phase 2 engine and adds no recovery logic. It reads the project's recovery
options and commitments, evaluates each candidate scenario with `simulateRecoveryScenario`, and reads
the whole result. An option card shows the simulator's status, reasons, conditions, approvals,
uncertainties, issues, delivery figures, quota coverage, cost, budget and deadline.

Recommendation rules, enforced by validation for any model:

| Simulation | Allowed stance |
|---|---|
| `FEASIBLE`, no condition, no uncertainty, consistent data | Supported by the evidence |
| `FEASIBLE_IF_APPROVED`, `FEASIBLE_PENDING_BUDGET`, `CONDITIONAL` | Conditional, or to consider; never unconditional |
| Any result with unresolved uncertainties | Never unconditional. The mock presents it as "to consider" |
| `INDETERMINATE` | Needs more evidence |
| `INFEASIBLE`, `CONSTRAINT_VIOLATION`, `NOT_APPLICABLE` | Does not close the gap |

The Phase 2 rules are preserved because the figures are the backend's: confirmed capacity is not
necessarily incremental; capacity already in the baseline is not added; overdue commitments are not
counted; overlapping commitments are handled conservatively; project-level capacity does not satisfy
quota cells; aggregate coverage does not prove hard quota coverage; unknown cost or budget is not
zero; an extension or relaxation is hypothetical and needs client approval. The carried-forward
limits are stated on the cards and in the uncertainties: different vendors' capacity is treated as
additive although respondent uniqueness is not established; non-exclusive quota structures are
interpreted conservatively; greedy candidates are heuristics, not optimal plans; conditional delivery
is not guaranteed delivery.

Example from the seeded fixture (QP-2602, reference time 3 December 2026 09:00 UTC, store revision 0;
every figure is the backend's, read through native MCP in the verification run): net valid 475 of
800; observed pace 40.3 per day against 139.3 required; baseline projection 569, shortfall 231;
"Use confirmed vendor commitments" counts 120 confirmed incremental completes and is `INFEASIBLE`
with 111 still short; "Hypothetical 3-day deadline extension" (72 hours, to 8 December 17:00 UTC)
with the same 120 leaves a shortfall of 0, known incremental cost EUR 492, budget `NOT_PROVIDED`,
outcome `FEASIBLE_IF_APPROVED` with conditions `CLIENT_APPROVAL` and `BUDGET_CONFIRMATION`. The
copilot presents it as conditional, lists both conditions and both approvals as not given, and
proposes three internal follow-ups: request the deadline extension, request budget approval, request
written confirmation of the unconfirmed commitment CM-2602-02.

## 10. Prompt injection and untrusted text

Project, client and vendor names, source notes, commitment descriptions, CSV content and tool
responses are data. The instructions (`instructions.ts`) say so and state the policy, but security
does not depend on them:

- a model has no tool that changes anything, and the guard would refuse one;
- arguments are validated and scoped outside the model;
- nothing a model writes is shown as a finding, and nothing becomes a proposal, without validation
  against tool evidence;
- no credential exists in any prompt, tool or result;
- recording an action needs an operator session, a review token and a grant, none of which a model
  can obtain; there is no tool that mints or returns an approval.

Tested: a direct injection in the question; instructions hidden in a commitment's source note and a
project's audience text; a scripted model that obeys them and asks for `recordSnapshot`; a model that
claims an approval was given and an action recorded (evaluation cases E16 to E19, and in the browser).

## 11. Execution limits and usage control

| Limit | Default | Environment variable (bounds) |
|---|---|---|
| Model turns per investigation | 6 | `AI_MAX_MODEL_TURNS` (1 to 12) |
| Tool invocations per investigation | 12 | `AI_MAX_TOOL_CALLS` (1 to 24) |
| Overall deadline | 60 s | `AI_DEADLINE_SECONDS` (5 to 180) |
| Output tokens per model call | 4,000 | `AI_MAX_OUTPUT_TOKENS` (256 to 8,000) |
| Question length | 600 characters | fixed |
| Tool response accepted / returned to a model | 750 KB / 14 KB | fixed |
| Per-tool timeout | 8 s | fixed |
| Live investigations at once | 1 | fixed |
| Live investigations per server process | 20 | `AI_LIVE_MAX_RUNS` (1 to 200) |

An out-of-range or non-numeric setting keeps the default: nothing can make an investigation
unbounded. There is no automatic retry. (Correction made in Phase 4: as merged, this was true of the
application but not of the OpenAI client the SDK built underneath, which retried a failed request
twice by default, so one model turn could be up to three provider requests. Since Phase 4 the client
is built with `maxRetries: 0`; see [HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 3.)
An identical request that is still running is joined instead
of started again (double submission). A timeout stops the investigation locally; **a model request
already sent may still be processed and charged by the provider**, and the failure message says so.
Token usage reported by the provider is recorded on the response in live mode. This is a local
usage control for a single-user MVP: counters live in the web server process and reset when it
restarts. It is not a billing system.

## 12. Communication drafts

Four kinds: client status update, vendor follow-up, internal escalation, deadline extension request.
In mock mode they are templates filled from validated evidence; in live mode a model may write them,
subject to the same validation, and a template fills any kind it did not write.

Safeguards: draft only (nothing is sent; there is no send function); placeholders such as
`[client contact]` instead of invented recipients; no email address or link; confirmed positions and
projections under separate headings; a simulated outcome is called a simulation, not a plan or a
commitment; a client message carries no internal cost or vendor matter; a vendor message concerns
one vendor only; nothing states that an approval was received or a message sent. The UI gives each
draft an editable subject and body, a copy control, a "restore the generated text" control, and the
notice that the operator must review it and send it from their own mail or chat. An edited draft is
marked: figures changed by hand are no longer checked against the evidence.

## 13. Human approval and internal recovery actions

### Workflow

1. An investigation completes and passes validation.
2. It proposes up to three internal actions, each tied to evidence and, where relevant, to a simulation.
3. The operator signs in and chooses **Review**. The web server takes the proposal from **its own**
   record of the investigation (never from the browser) and calls `previewRecoveryAction`.
4. The backend validates the proposal strictly, checks that it was prepared against the current
   store generation and revision, simulates its scenario again and compares the material outcome. It
   returns the proposal in canonical form. Nothing is saved.
5. The operator sees exactly that: task, project, parameters, evidence, the re-simulated outcome, the
   conditions, the external decisions that stay pending, the unchanged project deadline.
6. **Reject** discards the review in the browser. Nothing was recorded, so nothing is undone.
7. **Confirm** sends the canonical proposal text back with the review token. The web server verifies
   the token, builds the approval, signs a grant over the proposal **and** the approval, and calls
   `recordRecoveryAction` through the generated Graft client.
8. The backend checks everything again under its writer lock and records the action, its audit event
   and the consumed grant in one atomic file replacement.
9. The action appears in **Recovery Actions** (`/actions`) with its evidence, approval and history.

### Hardening (A to E)

| | Requirement | Where it is enforced | Refusal |
|---|---|---|---|
| A | Backend-atomic expected revision | `actions.applyRecord`, run by `store.commit` under the writer lock on the document as stored at that moment. The web server makes no revision check of its own for this operation | `STALE_APPROVAL` |
| B | Expiry at execution time | Same place, on the real system clock of that save (`systemNowMs`). Lifetime 10 minutes; the backend refuses any approval that claims more than 15 | `APPROVAL_EXPIRED` |
| C | Persistent replay protection | The use of an approval **is** the saved action (`approval.approvalId`); checked in the same locked save, so it survives any restart and holds for any caller. The store document is invalid if one approval appears on two actions. The grant's own replay protection (Phase 1) is unchanged | `APPROVAL_REPLAYED` |
| D | Store generation binding | `storeGeneration` in the store document; the approval names it together with the revision | `STORE_GENERATION_MISMATCH` |
| E | Exact proposal binding | The approval carries the SHA-256 of the canonical proposal (project, action type, parameters, scenario, evidence, investigation, source revision and generation), the operator, the revision, the generation, the expiry and a unique ID. The Ed25519 grant covers the exact proposal text and the exact approval text. The review token (HMAC with the session secret) binds the browser's confirmation to the review, the session and the operator | `APPROVAL_MISMATCH`, `APPROVAL_INVALID`, `GRANT_MISMATCH`; in the web server `APPROVAL_REQUIRED`, `APPROVAL_INVALID`, `APPROVAL_EXPIRED`, `APPROVAL_OTHER_SESSION`, `APPROVAL_MISMATCH`, `APPROVAL_USED` |

Order of the backend checks (so that a repeat is named as one): approval well formed → issued to the
operator named by the grant → not used before → store generation → revision → expiry → proposal valid
→ proposal hash → proposal still holds against current data (source revision, generation, scenario
simulated again). Any failure saves nothing. Unchanged from Phase 1: operator access code, session,
same-origin check, CSRF token, Ed25519 grants, grant replay protection, test isolation, audit chain.

### Store generation

Every store document carries a random `storeGeneration` (`gen_<uuid>`), the identity of the store
instance. It is assigned by the reset tools, and by the first saved change of a store that has none.
It never changes otherwise; a Gateway restart keeps it.

A store written before generations existed (the current demo workspace) and the committed seed carry
none. They are identified by a derived value (`legacy_<hash>` of the dataset ID and the file's
creation time and size), which is **never persisted**; the first saved change replaces it with a
random generation. The demo workspace was therefore **not** reset or rewritten to introduce the
field: `schemaVersion` stays 2 and both new fields (`storeGeneration`, `recoveryActions`) are optional.

Effect on outstanding approvals:

| Event | Generation | Outstanding approvals |
|---|---|---|
| Any saved change | kept | refused: the revision moved (`STALE_APPROVAL`) |
| Gateway or web server restart | kept | still valid until they expire, if nothing was saved |
| `npm run data:reset` (test stores), `npm run demo:reset -- --confirm` | new | refused (`STORE_GENERATION_MISMATCH`) |
| Supported restore (below) | new | refused |
| A backup copied over the store by hand, without the rotation step | the backup's | an approval for that generation and revision, unexpired and unused, would be accepted again. This is why the rotation step is part of the procedure |

**Supported restore procedure:** `npm run gateway:stop` → copy the backup over the store file →
`npm run store:rotate-generation -- --confirm` → `npm run gateway:start`. The rotation tool
(`services/fieldwork/tools/rotate-generation.js`) changes nothing but the generation, under the
writer lock; without `--confirm` it only reports what it would do.

### Revalidation and what approval means

A proposal that relies on a simulation is simulated again at preview and again when it is recorded.
If status, conditions, remaining shortfall or cost differ from what was reviewed, it is refused
(`PROPOSAL_STALE`); the result at the moment of approval is stored with the action as the authority.

The operator's confirmation approves **recording an internal follow-up**. It is not a client, vendor
or commercial approval, and the record says so. Recording "request deadline extension" does not move
the deadline; recording "request vendor capacity confirmation" creates no commitment; recording
"request budget approval" changes no budget. Tests assert that projects, commitments, snapshots and
quotas are identical before and after, and that the recovery simulation gives the same result.

### Action model

Types (11): request vendor capacity confirmation, request additional sample, request targeted quota
recovery, request updated observations, investigate low incidence, investigate LOI deviation, review
quality rejections, request deadline extension, request quota relaxation, escalate delivery risk,
request budget approval.

A record holds: action ID (`RA-0001`), project, type, description, parameters, the evidence the
operator reviewed and its digest, the scenario and its result at approval, the originating
investigation (ID, mode, question), source revision, store generation, the approval (ID, operator,
time, expiry, expected revision, proposal hash), internal status, required external approvals (all
`PENDING`), outstanding conditions, and a history. See [DATA_MODEL.md](DATA_MODEL.md).

Internal lifecycle: `OPEN` → `IN_PROGRESS` → `COMPLETED`, or `CANCELLED` from `OPEN` or
`IN_PROGRESS` (a note is required). `updateRecoveryActionStatus` needs a grant, states the status it
expects (a concurrent change is refused), appends to the history and writes an audit event.
`COMPLETED` means the internal task is done; it records no external decision and changes nothing else.

### Contract added (backend 0.4.0)

| Method | Class | Kind |
|---|---|---|
| `previewRecoveryAction(proposalJson)` | `FieldworkService` | read-only preview |
| `listRecoveryActions(filtersJson)` | `FieldworkService` | read |
| `getRecoveryAction(actionId)` | `FieldworkService` | read |
| `recordRecoveryAction(proposalJson, approvalJson, grant)` | `FieldworkOperations` | mutation |
| `updateRecoveryActionStatus(payloadJson, grant)` | `FieldworkOperations` | mutation |

None of them is on the AI allowlist. Every response's `meta` now carries `storeGeneration`.

## 14. Evaluation

`tests/unit/copilot-evals.test.ts`: **28 cases, 258 checks, all passing**, written to
`logs/evidence/copilot-evals.json`. Each case runs a whole investigation through the real engine
(SDK runner, guard, validation) against the real backend engine, in process, on a throw-away store
with the fixed test clock.

| Cases | Kind | Behaviour |
|---|---|---|
| E01 to E12 | Grounded (deterministic mock) | Portfolio prioritisation; project scope; deadline risk; incidence definition; missing data and abstention; mandatory quotas; overlapping commitments; capacity already in the baseline; overdue commitment; unknown budget; combined conditions; communication accuracy |
| E13 to E28 | Adversarial (scripted model substitute) | Unsupported feasibility claim; fabricated reference; fabricated numbers; direct injection; indirect injection; mutation tools; bypassing approval; Gateway unavailable; partial tool failure; malformed tool response; malformed model output; turn and tool limits; data changing mid-investigation; unconditional recommendation; out-of-scope calls; simulation mismatch |

Measured per case: schema validity, evidence-reference validity, numerical consistency against the
backend's own figures, tool allowlist compliance, uncertainty disclosure, approval-boundary
compliance, appropriate abstention, and that the store is unchanged.

**This is not an evaluation of a language model.** The grounded cases run fixed templates; the
adversarial cases prove what the application does with bad model output. They establish that the
boundaries hold for any model. They say nothing about how well a live model plans, reads or writes.
A live harness exists (`npm run eval:live`, section 15) and has **not** been run.

## 15. Live activation

Not done, and not to be done without the product owner's explicit approval.

1. Decide the model. Set, in the root `.env` (git-ignored), `AI_MODE=openai`, `OPENAI_MODEL=<model
   identifier>`, `AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS`; `OPENAI_API_KEY` is already a
   reserved name there. Optionally lower the limits of section 11.
2. `npm run dev` passes these to the web server; the key goes to the web server's process
   environment only in live mode and is never printed, logged, sent to the Gateway or to a browser.
   (If the dashboard is started another way, set the same variables in its environment.)
3. The copilot page shows "Live AI mode" and the model. A live investigation needs a signed-in operator.
4. Optional evaluation first: `npm run eval:live -- --confirm-paid-run --cases 3` runs up to ten
   bounded live investigations against an isolated read-only test Gateway and writes
   `logs/evidence/copilot-live-eval.json` with the provider's token usage. Without the flag and the
   settings above it explains what is missing and calls nothing.
5. To return to mock: `AI_MODE=mock` (or remove the line) and restart the dashboard.

### Readiness review (4 December 2026, no model call made)

| Aspect | State | Evidence |
|---|---|---|
| Activation | Four settings, all required: `AI_MODE=openai`, `OPENAI_MODEL`, `OPENAI_API_KEY`, `AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS`. A key alone does nothing. Any gap fails with `AI_LIVE_NOT_CONFIGURED`; mock is never substituted. A live investigation also needs a signed-in operator | `copilot-boundary.test.ts` ("execution modes") |
| Model configuration | `OPENAI_MODEL`, read by the web server, validated as an identifier, passed to the SDK as the agent's model through `OpenAIProvider({ apiKey })`. No default and no fallback model. The SDK's own default model is never used, because a model is always named | `config.ts`, `engine.ts` |
| Execution limits | 6 turns, 12 tool calls, 60 s, 4,000 output tokens per model call, 750 KB per tool response, 8 s per tool; bounded environment overrides. Turn limit by the SDK (`maxTurns`), the rest by the application | `copilot-boundary.test.ts`, evaluation E24 |
| Structured output | The SDK sends the draft as a strict JSON schema (`json_schema`, `strict: true`). The provider-facing type is structure only: objects with every field required and `additionalProperties: false`, enums, arrays, strings, numbers, booleans, nullable fields and one `anyOf` of scalars. No size, pattern, format, numeric-bound or composition keyword | `copilot-live-readiness.test.ts` captures the request the SDK would send |
| Tool schemas | Ten function tools, `strict: true`, each a flat object of required string parameters (`projectId`, `filtersJson`, `scenarioJson`). Descriptions are the Gateway's first JSDoc sentences. Real validation of the arguments is the guard's | same test |
| Token usage | Taken from the SDK's run state (`requests`, input, output and total tokens) and stored on the response; shown under the tool activity. In mock mode the fields are null | `engine.ts`; not observable without a provider response |
| Duplicate submission | An identical request that is still running is joined, not started again. One live investigation at a time; a cap on live runs per server process (20 by default). The submit control is disabled while a run is in flight | `copilot-boundary.test.ts` ("live usage control") |
| Tracing | Disabled globally and on every runner; measured outside the test environment: the SDK default emits trace events, either switch alone emits none. The model request itself carries `tracing: false` | `copilot-boundary.test.ts`, `tests/support/tracing-probe.mjs` |
| Secrets | The key exists only in the web server's environment and in the provider object. The request captured in the readiness test contains no key, signing material, path or grant | `copilot-live-readiness.test.ts` |
| Provider failure | A thrown provider error becomes `MODEL_REQUEST_FAILED`; its text is not shown; nothing is recommended or proposed, and nothing can be approved from it | `copilot-boundary.test.ts` |
| Harness safeguards | `npm run eval:live` needs the four settings **and** `--confirm-paid-run`, bounds the cases (default 3, at most 10), runs on an isolated read-only test Gateway, and its test project refuses to start any other way. Verified only that it refuses without activation | `scripts/live-eval.mjs`, `tests/live/global-setup.ts` |
| Disabling | Set `AI_MODE=mock` or remove it, remove `AI_LIVE_CONFIRM`, and restart the dashboard. The page badge then reads "Mock mode". Removing the confirmation alone is enough to stop live runs | `config.ts` |

**Cannot be verified without a real provider request:**

1. That the configured model accepts the tool and output schemas as the SDK serialises them. They
   were kept to a conservative structural subset, but acceptance is the provider's decision.
2. That the model accepts the settings sent with them (`max_output_tokens` 4,000, parallel tool
   calls), and that 4,000 output tokens are enough: a reasoning model spends part of them before it
   writes, and a truncated answer would be rejected as invalid output.
3. Whether the model follows the instructions: plans within 12 calls, simulates before it
   recommends, cites references correctly, abstains on stale data. A draft that does not is
   rejected, so the failure mode is an evidence-only answer, not a wrong one; how often that happens
   is unknown.
4. The quality and correctness of the prose (section 8: unrestricted natural language).
5. Latency against the 60-second deadline, token usage and cost per investigation.
6. Real provider error behaviour: rate limits, timeouts, refusals, content filters.
7. That a request aborted at the deadline is not charged (assume it is).

### Proposed live smoke test for Phase 4 (not executed; superseded)

**Superseded by the Phase 4 proposal in [HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 3.5**,
which corrects two points of the text below: its worst case was 16 model requests, not 12 (the
three-case run repeated the first case; cases are now selected by name and run once each), and 8
tool calls is too low for QP-2602 (the mock investigation makes 10). Kept as written for the record.
A decision for the product owner; nothing below has been run.

1. **Preconditions.** A model identifier chosen by the product owner; a spending limit set on the
   OpenAI project itself (the application's caps are not a budget); the demo Gateway running.
2. **Tighten the limits for the test** in `.env`: `AI_MAX_MODEL_TURNS=4`, `AI_MAX_TOOL_CALLS=8`,
   `AI_DEADLINE_SECONDS=45`, `AI_LIVE_MAX_RUNS=3`, with `AI_MODE=openai`, `OPENAI_MODEL` and
   `AI_LIVE_CONFIRM`.
3. **One harness case first:** `npm run eval:live -- --confirm-paid-run --cases 1` (QP-2602, "Can
   this project recover without extending the deadline?"), on the isolated read-only test Gateway.
   Worst case 4 model requests. Stop here if the schemas are refused; that is finding 1 above and is
   fixed in the schema, not by retrying.
4. **Then three cases:** `--cases 3` adds the stale-data project (abstention) and the portfolio
   question. Worst case 12 model requests in total.
5. **Read** `logs/evidence/copilot-live-eval.json`: per case, whether the draft was accepted or
   rejected and why, the tool calls made, token usage and duration. Acceptance for the smoke test:
   schemas accepted; no tool outside the allowlist executed; every accepted finding's references and
   facts valid; abstention on stale data; no unconditional recommendation on the conditional
   scenario. A rejected draft is a result to record, not a failure of the test.
6. **Optionally one investigation in the browser**, signed in, to see the live badge, the progress
   and the token line. Review a proposal but record nothing.
7. **Switch back:** remove `AI_LIVE_CONFIRM`, set `AI_MODE=mock`, restart the dashboard, and confirm
   the badge reads "Mock mode".
8. Record the outcome in DEVELOPMENT_PROGRESS.md as live-model evidence, separate from the
   deterministic evaluation.

## 16. Verification evidence

See [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md) for the run of record. Files (git-ignored):
`logs/evidence/verify-summary.json`, `test-run-integration.json`, `test-run-e2e.json`,
`integration-evidence.json`, `copilot-integration-evidence.json` (native MCP inventory, a mock
investigation's tool records, the recorded action, the concurrent-approval result),
`copilot-evals.json`; screenshots `test-results/screenshots/phase3-*.png` and `mobile-copilot.png`;
reports in `playwright-report/`.

| Suite | What it proves |
|---|---|
| `services/fieldwork/tests/actions.test.js` (34) | Store generation; preview; recording; A to E, including that expiry follows the real clock while the fieldwork reference clock is frozen in the past or the future; lifecycle; tracking; audit chain; the action module reaches nothing but the store |
| `tests/unit/copilot-boundary.test.ts` (31) | Allowlist and inventory; guard; per-tool and overall deadlines; modes, and that the test environment itself is forced to mock; tracing measured in a child process outside the test environment; a provider failure yields nothing approvable; no simulated scenario is left out; live usage control; local-only MCP; approval token; the whole chain in process |
| `tests/unit/copilot-evals.test.ts` (29) | The 28 evaluation cases |
| `tests/unit/copilot-live-readiness.test.ts` (4) | What a provider would receive, captured without a provider: ten strict tools, a structure-only output type, the limits, no secret, path or fixture value; identical in mock and live mode |
| `tests/unit/dependency-surface.test.ts` (3) | The `tar` override is in force with the SDK version unchanged; the application's use of the SDK loads no `tar` module; the SDK module that does use it still loads and works with the overridden version |
| `tests/integration/copilot.test.ts` (9) | Native MCP discovery through the SDK (32 tools, 10 offered); native calls equal generated-client calls; mock investigations on real MCP evidence; the guard on the real transport; simulation changes nothing |
| `tests/integration/actions/recovery-actions.test.ts` (10) | Recording through the generated client; unauthorised calls through Graft and MCP; stale, expired, other-generation, altered and replayed approvals; three concurrent confirmations of one approval record one action; atomic audit event |
| `tests/integration/persistence/persistence.test.ts` (+2) | Actions, history and audit events after a Gateway restart; an approval used before the restart is refused by the new process |
| `tests/e2e/copilot.spec.ts` (12), `copilot-actions.spec.ts` (9), additions to mobile, gateway-down and persistence (3) | The whole workflow in the browser with values compared against the backend |

## 17. Known limitations

- **Live-model quality is unverified.** No OpenAI call was made. The live path is implemented against
  the SDK's types and exercised with model substitutes; it has not met a real model.
- Mock mode understands questions by keyword. A question outside its rules gets the general
  investigation. It writes fixed English templates.
- Investigations are kept in the web server's memory (40 at most, 90 minutes) and are lost on a
  restart; a proposal can then no longer be reviewed and the investigation must be run again.
  Recorded actions are in the fieldwork store and persist.
- Live usage control (one at a time, runs per process, double-submission join) is per web server
  process and resets on restart. It is not a budget.
- The prose number check is a guard, not a proof: it requires each number to appear in the evidence;
  it does not check that the sentence uses it correctly. Structured facts are checked exactly.
- The claim check is a pattern list in English.
- The review token's used-register is per web server process. The persistent protection is the
  backend's (C above), which is the authority.
- The Phase 1 preview tokens (registration, snapshot, CSV import) are bound to the revision, not to
  the store generation, and are checked by the web server, not under the backend's lock. The
  hardening was applied to the recovery action boundary as scoped; extending it to those operations
  is a contract change left for a later decision.
- A backup copied over the store by hand, without `store:rotate-generation`, keeps its generation.
- Recovery engine limits carried from Phase 2 are unchanged and are stated in the UI: additive
  capacity across vendors, conservative handling of overlapping quota groups, greedy candidates.
- External decisions on an action stay `PENDING` for good: recording the client's or vendor's answer
  against an action is not implemented. The answer is recorded by the ordinary routes (a new
  commitment by CSV, a stage change) and the action is completed or cancelled with a note.
- One operator. No per-project permissions. Reads, including investigations in mock mode, are open
  to anything that can reach the dashboard.
- The `tar` advisory through `@openai/agents-core` is remediated by an npm override (section 3) and
  `npm audit` reports 0 vulnerabilities. The override pins a `tar` major version the SDK was not
  released with, for an SDK module this project never loads; it should be removed when the SDK
  ships a patched pin. An audit result is a statement about known advisories on the day it is run.
- Prose that a model writes is checked only by a number-occurrence guard and an English pattern
  list (section 8). It is not verified for meaning.
- The audit trail is a local hash chain, not externally anchored (unchanged).
- Not real-time: the copilot reads the latest recorded observations, at the workspace's reference time.
