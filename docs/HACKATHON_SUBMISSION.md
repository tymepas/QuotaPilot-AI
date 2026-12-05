# Hackathon submission content

Copy-ready text for the *Build Without APIs* AI Hackathon (5 December 2026). **Nothing has been
submitted.** The organisers' actual form, questions, word limits, deadlines, eligibility rules and
judging criteria were not available when this was written: check them and adapt the text. Items
marked **[confirm]** need a decision or confirmation first.

## Title

**QuotaPilot AI: Fieldwork Operations Copilot for Market Research**

## One line

An evidence-grounded copilot that tells market research project managers which surveys in
fieldwork are at risk, why, and which recovery options the data actually supports, with every
operational decision left to a human.

## Descriptions

**About 50 words.** QuotaPilot AI monitors surveys already in fieldwork. A deterministic backend
calculates delivery, pace, quota and vendor risk and simulates recovery scenarios; an AI copilot
investigates through read-only native MCP tools and cites its evidence; operators approve internal
follow-ups. GraftCode exposes one backend to the dashboard and the AI without hand-written REST.

**About 100 words.** Project managers in sample-only market research run many surveys at once,
across survey platforms, spreadsheets and vendor e-mails. Spotting which project will miss its
deadline, and whether a recovery is really feasible, is slow and error-prone. QuotaPilot AI sits on
top of existing platforms and does not create surveys or deploy sample. Its deterministic engine
calculates net valid delivery, pace, quota and vendor risk and simulates recovery scenarios with
their costs, conditions and approvals. An AI copilot investigates through ten read-only GraftCode
MCP tools and every finding cites tool evidence. Proposed follow-ups are recorded only after a
signed-in operator reviews and confirms them.

**About 200 words.** Fieldwork is where market research projects succeed or slip. A project manager
juggles survey platforms, quota sheets and vendor updates, and must decide quickly which project is
at risk, why, and what recovery is realistic: more vendor sample, a deadline extension, a quota
change, each with costs and approvals. QuotaPilot AI is a fieldwork operations copilot for that
decision. It complements existing survey platforms: it never scripts or launches surveys, recruits
respondents, deploys sample or sends e-mail. A deterministic backend is the single source of every
number: net valid completes, required versus observed pace, an illustrative baseline projection,
quota and vendor intelligence, and a recovery simulator that refuses to double-count baseline
delivery, count overdue commitments, sum overlapping quota capacity or treat an unknown budget as
unlimited. An AI copilot, built on the OpenAI Agents SDK, investigates through ten read-only tools
that GraftCode publishes as native MCP; its output is checked against the evidence of its own tool
calls before anything is shown. It can propose an internal follow-up, which a signed-in operator
reviews and confirms; the backend re-validates it atomically. GraftCode generates the typed client
the dashboard uses and the MCP tools the AI uses, from the same two backend classes, so no REST
business endpoints were written.

## Problem statement

In sample-only market research, a project manager oversees several surveys in fieldwork at the same
time. Delivery data arrives from survey platforms and vendors at different times and in different
shapes. The questions that matter (which project will miss its target, whether a quota cell is
behind, whether a vendor's promised capacity is real and additional, whether an extension or extra
sample would close the gap and what it would cost) are answered by hand, under deadline pressure,
from partial data. Mistakes are typical and costly: counting capacity already in the baseline,
treating missing data as zero, adding overlapping quota groups, or reading a projection as a promise.

## Proposed solution

A decision-support layer for fieldwork already in progress:

1. **Monitor.** Record snapshots by form or CSV; every figure is calculated by one deterministic backend.
2. **Analyse.** Survey performance, incidence under a named policy, quota cells (hard and soft, never added across overlapping groups), vendor delivery and quality, data freshness.
3. **Anticipate.** An explainable, illustrative constant-pace baseline projection and rule-based risk levels with their evidence.
4. **Recover.** A read-only simulator for vendor commitments, additional requests, hypothetical extensions or quota relaxations, with incremental cost, budget status, conditions and the external approvals each scenario would need.
5. **Investigate with AI.** A copilot that answers in plain language, cites tool evidence for each finding, shows every simulation it ran, states uncertainties, and drafts (never sends) communications.
6. **Decide as a human.** Internal follow-ups are recorded only after operator review and confirmation, with an audit trail. External decisions stay pending.

## Target users

Fieldwork and project managers at market research agencies and sample-only research operations;
operations leads overseeing a portfolio of surveys in fieldwork.

## Key features

- Fieldwork Command Centre: portfolio KPIs with reporting coverage, a rule-based attention queue, prioritised projects.
- Project views: overview and explainable forecast, survey performance, quota intelligence, vendor intelligence, quality and history.
- Deterministic recovery simulator with candidate scenarios.
- AI Fieldwork Copilot with live tool-activity, evidence explorer, recovery option cards, material uncertainties and editable drafts.
- Human-approved internal recovery actions with tracking and audit history.
- Preview-then-confirm data entry (registration, snapshots, CSV import) behind operator sign-in.

## Unique differentiators

1. **Deterministic numbers, AI interpretation.** The model never calculates; it reads the backend's figures and the simulator's results, and its output is validated against them.
2. **Explainable recovery.** Each scenario shows what is confirmed, what is conditional, what it costs, and which approvals it needs, with stated assumptions.
3. **Evidence-grounded investigations.** Every finding cites application-issued evidence references; numbers are checked against the evidence; every simulation is shown, including unfavourable ones.
4. **Genuine GraftCode integration.** One backend, two generated surfaces: a typed Graft client for the dashboard and native MCP tools for the AI.
5. **Human-controlled operations.** The AI has no tool that changes data; recording a follow-up requires a signed-in operator, a review, and a backend check of the exact proposal.

## Technology stack

Next.js 16 (App Router), React 19, TypeScript 6, Tailwind CSS 4, Recharts, Zod; GraftCode Gateway
1.5.1 (native Windows) hosting a plain JavaScript (CommonJS) backend with no dependencies; the
GraftCode-generated client `@graft/npm-quotapilot-fieldwork` 0.4.0; native MCP (32 tools, 10
allowlisted for the AI); OpenAI Agents SDK 0.23.1; file-backed JSON store with a hash-chained local
audit trail; Ed25519-signed single-use operator grants; Vitest and Playwright.

## GraftCode integration

The backend is two plain classes: `FieldworkService` (reads, previews, analytics, simulation) and
`FieldworkOperations` (changes, each requiring a signed operator grant). The GraftCode Gateway loads
them and publishes every public method twice: as a generated, typed npm client (a "Graft") and as a
native MCP tool. The dashboard's server calls the backend only through the generated client; the AI
copilot calls it only through the Gateway's native MCP endpoint. No REST business endpoint was
written (the only route is a connectivity health probe), and the same method returns identical
results through both surfaces (tested).

```
Dashboard:   Browser → Next.js server (127.0.0.1) → generated Graft client → GraftCode Gateway → backend
AI:          Browser → Next.js server → OpenAI Agents SDK → read-only invocation guard → native GraftCode MCP → deterministic engine
Approval:    Operator confirmation → Next.js server → signed grant + approval → generated Graft client → backend atomic validation → action record + audit event
```

## AI architecture

One agent on the OpenAI Agents SDK, run on the server. It is offered ten read-only tools out of 32
(three independent checks: SDK tool filter, offer, invocation guard; deny by default). Arguments are
validated and scoped outside the model; results become evidence items with references issued by the
application. The model returns a structured draft that is accepted only if its references exist, its
structured figures equal the evidence, its recovery stances match the simulations, and it claims
nothing unsupported; otherwise the answer falls back to evidence only, with no recommendation or
proposal. Tracing to the provider is disabled. **Default mode is mock**: a deterministic planner
replaces the model behind the same runner, tools and validation, and calls no model. The live
OpenAI path is implemented and **one live case has passed validation**: of three authorised runs of
case L01 with `gpt-6.1-terra`, the first two reached the model and ran only read-only tools, but their
answers were rejected by the application's validation and fell back to evidence only. After the
simulation-reference and output-ownership fixes, the third run passed validation (three provider
requests, six successful read-only native MCP calls, no mutation tool, the backend authoritative for
every simulation result). **Broader live-model reliability is unverified**: one validated case, no
other case, portfolio question, stale-data case or live extension scenario has been run.

## Security and human approval

Operator sign-in, same-origin checks and CSRF tokens on every change; single-use Ed25519 grants bound
to the exact operation and arguments; for recovery actions, an approval checked by the backend under
its writer lock (exact proposal, operator, store generation, revision, expiry, not used before), saved
atomically with its audit event. The Gateway has no authentication of its own and listens on all
interfaces, so changes are enabled only when a firewall block is verified. Synthetic data only.

## Demonstration workflow

Command Centre → QP-2602 project → copilot question "Can this project recover without extending the
deadline?" → recovery simulation of a hypothetical extension → operator review of a proposed internal
follow-up → audit history. See [DEMO_SCRIPT.md](DEMO_SCRIPT.md).

## Current implementation status

Phases 0 to 4, two live-AI fixes and the final usability pass are implemented, tested and merged into
`main` of the private repository (pull requests 1 to 7). Local unified verification passed on this
machine (counts in [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md)); these are local results, not
CI. Runs locally; not deployed. Mock-mode AI verified; one live case (L01) validated; broader
live-model reliability unverified.

## Known limitations

Live model behaviour beyond the one validated case (L01), and its cost across other questions, are
unverified; contradiction checks on model prose are English-only and pattern-based; deterministic
evaluation cases do not measure language-model reasoning; model-written prose is only partly
machine-checked; one operator role; local single-user MVP on synthetic data; local (not externally
anchored) audit trail; investigations are kept in web-server memory; external decisions against
recorded actions are not recorded; the Gateway contacts GraftCode when it starts; network isolation
verified as firewall configuration only.

## Future roadmap

Connectors to survey and sample platforms (read-only first); multi-user roles and per-project
permissions; recording client and vendor decisions against actions; the same approval hardening for
data-entry operations; a database; validated live-model evaluation at scale; scheduled monitoring
and alerts.

## Repository

`https://github.com/tymepas/QuotaPilot-AI` **[confirm]**: the repository is **private**. Making it
public needs the decisions in [HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 7 (GraftCode
registry identifier and vendored rules, commit e-mail metadata, licence). If the organisers need
access, prefer adding reviewers to the private repository, or submit a recorded demonstration.

## To confirm with the organisers

Submission form and fields; word limits; deadline and time zone; whether a public repository, video
or deployed URL is required; team details; judging criteria; whether a mock-mode demonstration is
acceptable if live model use is not shown.
