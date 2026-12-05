# QuotaPilot AI

**Intelligent Market Research Fieldwork Operations Copilot**
*Monitor. Analyse. Anticipate. Recover. Deliver.*

**Built by [Garvit Mathur](https://github.com/tymepas)**: a solo project by a Market Research Project
Manager with over five years of professional experience, built for the **Build Without APIs AI
Hackathon** (5 December 2026, Paytm Office, Noida), organised by EtriqAI Developers and powered by
GraftCode.

> **The backend calculates. The AI investigates. The human decides.**

---

## Overview

QuotaPilot AI is a decision-support platform for market research **fieldwork operations**. It starts
when a survey is already in fieldwork: it reads delivery progress, quotas, quality and vendor data,
calculates each project's position and pace with transparent rules, explains which projects need
attention and why, and lets a project manager test recovery options before deciding anything.

Its workflow is:

**Monitor → Investigate → Simulate → Recommend → Human review → Record and track**

QuotaPilot AI does **not**:

- create, script, host or launch surveys (registering a project only means "start monitoring it");
- recruit respondents or replace a survey or panel platform;
- deploy sample automatically or contact vendors and clients;
- change a project's real deadline, quotas or budget;
- approve vendor spending on anyone's behalf.

All data in this repository is **synthetic**: the clients, projects, vendors and figures are fictional.

This is a **local, single-user hackathon MVP**. It has not been deployed.

## The real-world problem

A fieldwork project manager runs many sample-only surveys at once, with figures arriving from survey
platforms, spreadsheets and vendor e-mails. Collecting numbers is not the hard part. The hard part is
knowing, early enough:

- which projects will miss their deadline at the current pace, and by how much;
- whether the **total** sample is on track while a **mandatory quota** (for example, respondents aged
  55+) is quietly falling behind;
- which vendor capacity is actually confirmed, additional to normal delivery, and available before
  the deadline;
- what each recovery option would cost, and which approvals it would still need.

Mistakes here are expensive: late deliveries, unmet quotas, double-counted vendor capacity, or
spending approved on an unconfirmed promise.

## The solution

QuotaPilot AI combines three things:

1. **A deterministic fieldwork engine** that calculates delivery, pace, risk, quota coverage, vendor
   performance and recovery scenarios with stated rules. Every figure on screen comes from it.
2. **An AI Fieldwork Copilot** that investigates a question by calling read-only backend tools,
   cites the evidence for every finding and interprets the simulator's results. It cannot change data.
3. **A human approval boundary**: an internal follow-up action is recorded only when a signed-in
   operator reviews and confirms it.

## Key capabilities

| Module | What it does |
|---|---|
| **Fieldwork Command Centre** (`/`) | Portfolio KPIs, risk distribution, next deadlines, a rule-based attention queue and a prioritised project table. Stale data is called out, never counted as current |
| **Project Monitoring** (`/projects`) | Observed delivery, required versus observed pace, an illustrative projection, every risk rule that fired with its observed value and threshold, quality, incidence, quota groups, vendors and history |
| **Risk explanations** | On an individual project's pages, the risk badge opens an explanation of the overall level and any mandatory quota cell that is more serious on its own. In the Project Monitoring list the badge is not interactive; a "Why …?" link leads to the project's explanation |
| **Survey performance, Quotas, Quality** | Incidence trends, length of interview, quota cells with their own pace and projection (overlapping groups are never added together), confirmed rejections |
| **Vendor Intelligence** (`/vendors`) | Allocation fulfilment, rates with their own denominators, stated capacity kept as confirmed, unconfirmed or unknown. No composite vendor score |
| **Recovery Simulator** (`/recovery`) | Deterministic, read-only scenarios: confirmed commitments, hypothetical requests, a deadline extension, a quota relaxation and a budget. Shows total-sample and mandatory-quota shortfalls separately |
| **AI Fieldwork Copilot** (`/copilot`) | Evidence-backed investigations through native MCP tools; recovery option cards built from the simulator's own results; editable drafts it never sends |
| **Recovery Actions** (`/actions`) | Internal follow-ups proposed by the copilot and approved by an operator, with status tracking and an audit history |
| **Register Project, Import Data** | Preview, then confirm: monitoring registration, snapshots, corrections and five CSV templates, validated by the backend before anything is saved |

Unknown data stays unknown: it is shown as "—", "Not reported", "Not tracked" or "Not provided", never
as zero, and never makes a project look on track.

## Hackathon alignment

The official problem statement asks for a functional, real-world application that uses GraftCode to
connect its components without traditional API integration. It suggests three integration
directions: frontend-to-backend, backend-to-backend, and AI and MCP. QuotaPilot AI implements **two**
of them, both reaching the same authoritative business logic:

| Direction | How QuotaPilot AI uses it |
|---|---|
| **Frontend-to-backend** | The trusted Next.js server calls the fieldwork service's methods through the **generated Graft client**, over a WebSocket connection to GraftCode Gateway |
| **AI and MCP** | The AI Fieldwork Copilot calls the same methods as **native GraftCode MCP tools** to gather evidence and run deterministic recovery simulations |
| Backend-to-backend | Not implemented: there is one backend service |

How it addresses the evaluation criteria:

- **Meaningful GraftCode implementation.** GraftCode Gateway is the only path between the dashboard
  and the business logic, and the only path between the AI and the business logic. No REST endpoint
  was written for any business operation.
- **Working application functionality.** Eight product modules work end to end on a real Gateway,
  with automated tests and a manual walkthrough (see "Engineering and testing").
- **Real-world problem solving and innovation.** It addresses daily fieldwork decisions (deadline
  risk, quota recovery, vendor capacity and cost), designed from hands-on project-management practice,
  with the AI kept on the read-only side and every operational decision left to a person.

Submission status: the repository is private, and publication and judging are still pending.

## GraftCode integration

### What GraftCode provides here

- **[GraftCode Gateway](https://graftcode.com)** (`gg.exe`, version 1.5.1) hosts the backend package
  `services/fieldwork`.
  It loads two plain JavaScript classes and publishes their public static methods.
- **Generated Graft client.** From those classes the Gateway generates a typed client package
  (`@graft/npm-quotapilot-fieldwork`), installed with `npm run graft:sync`. Server code in
  `web/lib/server/` imports `FieldworkService` and `FieldworkOperations` from it and calls the methods
  as if they were local. The call travels over a WebSocket connection (`ws://127.0.0.1:80/ws` by
  default) to the Gateway, which runs the method and returns its result.
- **Native MCP.** The Model Context Protocol (MCP) is a standard way for an AI agent to discover and
  call tools. The Gateway serves the same methods as **MCP tools** on its own MCP endpoint
  (`http://127.0.0.1:81/mcp`). Each tool is one backend method, with a name, a description taken from
  the method's documentation, and a typed input schema. "Native" means the Gateway publishes them
  directly: no MCP server was written for this project.

### One backend, two consumers

GraftCode Gateway exposes **32 backend methods**, both to the dashboard (through the generated Graft
client) and as native MCP tools:

- 21 read methods and 4 preview methods in `FieldworkService` (they never change data);
- 7 methods that change data in `FieldworkOperations`, each requiring a signed, single-use operator
  grant that only the trusted web server can issue.

The copilot can access only the **10 explicitly allowlisted read-only methods** (for example `getDeliveryForecast`,
`getQuotaIntelligence`, `getRecoveryOptions` and `simulateRecoveryScenario`). Because both consumers
reach the same deterministic code, a figure the AI cites is the figure the dashboard shows.

### Why this avoids a conventional REST layer

Each business operation is a method on a backend class. Adding or changing one means editing the
class and regenerating the client; there is no route, controller or request schema to keep in sync
for each operation, and the AI tools stay aligned automatically. What remains is transport and
protocol, not hand-built API integration: the browser still talks HTTP to the Next.js server, the
server talks WebSocket to the Gateway, and MCP runs over HTTP. The optional live AI mode also calls a
hosted model through OpenAI's API. The only hand-written HTTP route is a thin health probe
(`web/app/api/health/route.ts`), not a business endpoint.

More detail: [docs/GRAFTCODE_INTEGRATION.md](docs/GRAFTCODE_INTEGRATION.md).

## System architecture

```mermaid
flowchart TB
    browser["Browser<br/>Next.js pages"]

    subgraph server["Trusted Next.js server, bound to 127.0.0.1"]
        actions["Server components and Server Actions<br/>operator session, CSRF, preview tokens"]
        grants["Grant signer<br/>single-use Ed25519 operator grants"]
        client["Generated Graft client<br/>@graft/npm-quotapilot-fieldwork"]
        copilot["AI Fieldwork Copilot<br/>OpenAI Agents SDK, mock or live"]
        guard["Read-only allowlist of 10 tools<br/>invocation guard and response validation"]
    end

    llm["OpenAI model API<br/>live mode only"]

    subgraph gateway["GraftCode Gateway 1.5.1"]
        ws["WebSocket endpoint :80"]
        mcp["Native MCP endpoint :81<br/>32 tools published"]
        subgraph backend["services/fieldwork: deterministic backend"]
            read["FieldworkService<br/>read, preview, analytics, simulation"]
            write["FieldworkOperations<br/>changes: signed grant required"]
            engine["calculations.js, recovery.js<br/>pure and deterministic"]
        end
    end

    store[("File-backed JSON store<br/>hash-chained audit trail")]

    browser -->|HTTP| actions
    actions --> client
    actions -->|human-confirmed changes only| grants
    grants --> client
    client -->|WebSocket| ws
    ws --> read
    ws --> write
    actions --> copilot
    copilot --> guard
    guard -->|MCP over HTTP, read tools only| mcp
    mcp --> read
    copilot -.->|live mode only| llm
    read --> engine
    write --> engine
    read --> store
    write --> store
```

Key points:

- The browser never talks to the Gateway and never holds a credential.
- All figures are calculated once, in the backend. The web app formats them and never recalculates.
- **Human-authorised mutation boundary:** every method that changes data verifies a signed,
  single-use grant bound to the exact operation and arguments, under a writer lock. The copilot has no
  path to these methods.
- The Gateway itself has no authentication and listens on all network interfaces. That is why changes
  need a grant **and** a verified firewall block (see "Human approval and security").

More detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## AI Fieldwork Copilot

The copilot answers questions such as *"Can this project recover without extending the deadline?"*
for one project or the whole portfolio.

- **One agent, run on the server** with the OpenAI Agents SDK, connected to the Gateway's native MCP
  endpoint.
- **Three layers of tool control**: the SDK only turns allowlisted tools into model tools, only those
  are offered, and every invocation is checked again by the application's guard. A tool that is not on
  the read-only list is denied.
- **Evidence first**: findings, evidence references, the activity log and recovery option cards are
  produced by the application from tool results. Nothing a model writes is shown before validation
  accepts it against that investigation's own evidence; a rejected draft becomes an evidence-only
  answer with no recommendation.
- **The backend owns the numbers**: for a recovery option the model supplies only which simulation it
  means, its recommendation, a title and its reasoning. Outcome, conditions, approvals, uncertainties
  and figures come from the simulator. Every simulation made is shown, including unfavourable ones.
- **Drafts are never sent**: communication drafts are editable text for the operator.

### Mock mode and live mode

| Mode | What runs | Status |
|---|---|---|
| **Mock** (default, `AI_MODE=mock`) | No language model. A deterministic planner calls the **real** native MCP tools on the real Gateway and fills fixed templates from their results | Used for the demonstration. Its output is not model reasoning and is never labelled as such |
| **Live** (`AI_MODE=openai`) | The OpenAI Agents SDK with a hosted model, the same tools, guard and validation | Paid, off by default; requires explicit configuration (see "Local setup") |

**Live validation so far:** three authorised live investigations of case L01 (QP-2602, *"Can this
project recover without extending the deadline?"*) with `gpt-6.1-terra`:

- Runs 1 and 2 were **rejected safely by the application's validation** (an unresolvable simulation
  reference, then conditions copied into the wrong field). Each fell back to an evidence-only answer.
- The simulation-reference contract and field ownership were then corrected, so the model no longer
  restates the simulator's results.
- **Run 3 passed validation**: three provider requests, six successful read-only native MCP calls,
  no mutation tool invoked, and both non-extension scenarios reported as infeasible with the
  simulator's confirmed shortfall of 111.

One validated case does not establish general reliability. Live portfolio reasoning, stale-data
handling and live extension scenarios are **unverified**, the prose contradiction checks are
English-only and pattern-based (not full semantic validation), and model errors are not eliminated.
Details: "Live evaluation L01" in [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md).

## Demonstration scenarios

The demo workspace tells its synthetic story as of a fixed **demo reference time, 5 December 2026,
05:00 UTC**, so results are the same every time. All figures below come from the backend.

### Scenario A: delivery deadline risk (QP-2602, EV Purchase Intent Study)

| Figure | Value |
|---|---|
| Target | 800 valid interviews |
| Net valid now | 475 (325 outstanding) |
| Observed pace / required pace | 40.3 per day / 139.3 per day |
| Baseline projection at the deadline | 569, a projected shortfall of **231** |

The non-extension options (confirmed vendor capacity, then the lowest known cost) are **still
infeasible**. A **hypothetical 72-hour extension** combined with confirmed incremental vendor capacity
(120 completes) projects 810 and closes the gap, at an incremental cost of EUR 492. It is feasible only
with **client approval** of the extension, **budget confirmation** and **commercial approval** of the
EUR 492 incremental cost, none of which has been given, and only under the assumptions the simulator
lists.

The extension scenario is shown in **mock mode**. The validated live run (L01, run 3) evaluated the
two non-extension scenarios only.

### Scenario B: mandatory quota recovery (QP-2604, Snack Brand Health Monitor - Q4)

| Figure | Value |
|---|---|
| Target / net valid now | 1,200 / 847 |
| Total projected at the current pace | 1,583 (no total shortfall) |
| Mandatory Age 55+ cell | Critical: projected **49 short** |
| Confirmed incremental capacity for 55+ | 60 completes at INR 140 per valid complete |
| Using all 60 | INR 8,400 |
| Targeted plan: 49 completes | INR 6,860 |
| With a hypothetical budget of INR 7,000 | Feasible within recorded assumptions; INR 140 remaining |

A total-sample surplus does **not** satisfy a mandatory quota: the simulator shows the total and each
mandatory cell separately. The targeted plan's INR 1,540 difference from using the full capacity is a
**simulated potential cost reduction**, not realised savings. The lowest-known-cost candidate is a
heuristic: it is **not** proven to be the cheapest possible plan, and meeting each quota cell
separately does not establish that all cells can be met together.

Full narration and timing: [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Human approval and security

- **Operator sign-in** is needed only to change data. Monitoring, analytics, simulation and copilot
  investigations are read-only and need no sign-in.
- **Preview, then confirm.** Registrations, snapshots, corrections and CSV imports are validated and
  recalculated by the backend in a preview that saves nothing. Confirming re-submits exactly the
  previewed data; the server refuses a confirmation from another session, with different data, after
  a change to the store, after expiry or a second time.
- **Recovery actions are internal records.** An operator reviews and confirms a copilot proposal; the
  backend re-checks the exact proposal, operator, store generation, revision and expiry atomically with
  the save. Recording or completing an action never changes a deadline, quota, commitment, allocation,
  CPI or budget, and client, vendor and commercial decisions stay pending.
- **Write gate.** Saving is enabled only when this project's Gateway is verified as blocked from
  inbound network access by the firewall and a grant verification key exists
  (`npm run network:check`). The project never changes the firewall itself.
- **Secrets** stay in the git-ignored `.env` and `.quotapilot/` folder, go to the Gateway only through
  its process environment, and are never sent to the browser or to a model. The secret scanner
  (`npm run security:scan`) is part of `npm run verify` and is run before commits.
- **Audit trail.** Every saved change is an audit event in a local hash chain. It detects edits,
  deletions and reordering made outside the application. It is **not** tamper-proof or externally
  anchored: an administrator who rewrites the whole store cannot be detected.
- **Known exposure.** The Gateway has no authentication and listens on all interfaces; reads are open
  to anything that can reach it. See "Network exposure" in
  [docs/GRAFTCODE_INTEGRATION.md](docs/GRAFTCODE_INTEGRATION.md).

## Technology stack

| Layer | Technology |
|---|---|
| Integration | GraftCode Gateway 1.5.1 (native Windows, embedded Node.js 22): generated Graft client and native MCP |
| Backend | Plain CommonJS JavaScript, no dependencies, JSDoc types; file-backed JSON store with atomic writes and a hash-chained audit trail |
| Web | Next.js 16 (App Router, server components and Server Actions), React 19, TypeScript (strict), Tailwind CSS 4, Recharts, Zod |
| AI | OpenAI Agents SDK 0.23.1, MCP over streamable HTTP, deterministic mock planner |
| Security | Ed25519 signed single-use grants, CSRF tokens, same-origin checks, loopback-bound dashboard |
| Testing | Vitest, Playwright (Microsoft Edge), real-Gateway integration tests |

## Engineering and testing

| Metric | Result |
|---|---|
| Development phases completed | 5 (Phases 0 to 4), plus two live-AI fixes and a final usability pass |
| Pull requests merged | 7 |
| Final usability improvements | 13 |
| Unit tests | 1,262 passed |
| Integration tests against a real Gateway | 125 passed |
| Playwright end-to-end tests (desktop, mobile, Gateway-down) | 138 passed |
| **Total automated tests** | **1,525 passed** (none skipped, no retries) |
| Native MCP tools published | 32 |
| Read-only tools allowlisted for the AI | 10 |
| Deterministic copilot evaluation cases | 28 passed |
| Product modules reviewed in a manual walkthrough | 8 |
| Live AI investigations passing validation | 1 (L01, run 3) |

These are **local** results of `npm run verify` on the developer's machine (5 December 2026: PASSED,
exit code 0). They are not GitHub CI results and not an independent security certification. The test
runner uses its own Gateway and a temporary store, so tests never touch the demo workspace.

### Manual walkthrough (5 December 2026)

The product owner walked through the running application:

- Command Centre and portfolio metrics; Project Monitoring and risk explanations; Vendor
  Intelligence; Recovery Simulator.
- AI Fieldwork Copilot in mock mode, with ten genuine native MCP invocations.
- A human-approved internal recovery action, **RA-0001**, recorded and then set to *In progress*,
  with two visible audit events. RA-0001 is an internal follow-up record: client and commercial
  approvals remain pending and the project's actual deadline did not change.
- A successful project registration **preview**, and the correct **rejection** of a CSV import that
  referenced an unregistered project.

Not executed in that walkthrough: saving a new project registration and a successful CSV import (both
are covered by the automated tests).

## Local setup

### Prerequisites

- Windows 10 or 11, Node.js 22 or later (developed on 24.20), npm 10 or later.
- `gg.exe` (GraftCode Gateway) in the repository root. It is git-ignored. Version 1.5.1 was used.
  Get it from GraftCode (`iwr grft.dev/get/gg | iex` in the repository root, per GraftCode's
  instructions).
- A GraftCode project key from <https://portal.graftcode.com>.
- Microsoft Edge (already on Windows) for the Playwright tests. No browser download is needed.
- Ports 80 and 81 free (Gateway) and 3000 (dashboard); 8090, 8091, 3100 and 3101 for the automated
  tests. Ports are configurable, see `.env.example`.
- Internet access when the Gateway **starts**: it contacts GraftCode's service at start-up. It was
  observed to keep working offline once started; an offline start is not supported or verified.

### Install

```powershell
Copy-Item .env.example .env
```

Put your own `GC_PROJECT_KEY` in `.env` (never commit it), then:

```powershell
npm install
```

`npm install` resolves the generated client `@graft/*` from the project's GraftCode registry through
the scoped entry in `.npmrc`; everything else comes from the public npm registry. If you use a
different GraftCode project, start the Gateway and run `npm run graft:sync` to install your own
generated client.

### Run

```powershell
npm run dev
```

This starts the Gateway if it is not running, waits until it answers, then starts the dashboard at
<http://127.0.0.1:3000> (loopback only). The Gateway keeps running afterwards; stop it with:

```powershell
npm run gateway:stop
```

Production-style run:

```powershell
npm run gateway:start
```
```powershell
npm run build
```
```powershell
npm run start
```

The demo workspace starts from the committed demo seed. To restore it later (the current file is
backed up beside it first; this replaces anything recorded in it):

```powershell
npm run demo:reset -- --confirm
```

Before a demonstration, follow the preflight in
[docs/HACKATHON_READINESS.md](docs/HACKATHON_READINESS.md), section 5.

### Enable saving changes

Reading and previewing work straight away. Saving needs two one-time steps, because the Gateway has no
authentication of its own and listens on every network interface.

1. **Operator access.** Creates the operator record, session secret and grant signing keys in the
   git-ignored `.quotapilot/` folder. You choose your access code at a hidden prompt (typed twice):
   it is never displayed, never written in clear and never passed on a command line. Run it yourself,
   in your own terminal:

   ```powershell
   npm run operator:set-code
   ```

   (`npm run operator:init` instead generates a code and writes it once to
   `.quotapilot/operator-access-code.txt` for you to read and then delete.)

2. **Network isolation.** Shows what is listening, which firewall rules apply to this project's
   `gg.exe`, and the exact one-time command an administrator can run to block inbound access to it from
   other machines. The project never changes the firewall itself.

   ```powershell
   npm run network:check
   ```

Then restart the Gateway. The bar under the header shows "Changes enabled" or "Read-only" for the
instance you are connected to. Details and the rollback command are in "Network exposure" in
[docs/GRAFTCODE_INTEGRATION.md](docs/GRAFTCODE_INTEGRATION.md).

### AI mode

Mock mode is the default and calls no model. Live mode makes **paid** model requests and runs only
when all of these are set in the web server's environment (see `.env.example`):
`AI_MODE=openai`, `OPENAI_MODEL`, `OPENAI_API_KEY` and `AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS`.
There is no automatic fallback between modes, and the provider client makes no automatic retry. Agents
SDK tracing is disabled.

### Commands

| Command | What it does |
|---|---|
| `npm run dev` | Gateway (if needed) and the Next.js dev server on 127.0.0.1 |
| `npm run gateway:start` / `gateway:stop` / `gateway:status` | Manage the local Gateway. Start is refused if ports are busy; stop only ever stops the process this project started |
| `npm run gateway:run` | Run the Gateway in the foreground |
| `npm run graft:sync` | Install the generated Graft client using the install command the Gateway printed |
| `npm run network:check` | Report the Gateway's network exposure and whether changes may be enabled. Changes nothing |
| `npm run operator:set-code` | Set up operator access with an access code you choose at a hidden prompt (recommended) |
| `npm run operator:init` | Create or rotate the local operator access material in `.quotapilot/` with a generated access code |
| `npm run demo:reset -- --confirm` | Restore the demo workspace to the demo seed (reference time 5 December 2026, 05:00 UTC; `--reference-time=` to choose another), after backing up the current file |
| `npm run data:reset` | Reset an isolated **test** store only (used by the test runner). Refused for the demo and operational stores |
| `npm run data:build-seed` | Regenerate the test fixture `data/seed.json` and the demo seed `data/demo-seed.json` from the deterministic generator |
| `npm run store:rotate-generation -- --confirm` | Last step of a store restore: gives the store a new generation so approvals issued before the restore are refused |
| `npm run test:unit` | Vitest unit tests |
| `npm run test:integration` | Tests against a real, isolated test Gateway: generated Graft client and native MCP |
| `npm run test:e2e` | Build, then Playwright (desktop, mobile, Gateway-down) against the isolated test Gateway |
| `npm run eval:live -- --confirm-paid-run` | Optional and **paid**, not part of `verify`: live-model evaluation of the copilot. Refuses to run without explicit activation (see [docs/PHASE3_AI_COPILOT.md](docs/PHASE3_AI_COPILOT.md)) |
| `npm run lint` / `typecheck` / `build` | ESLint, TypeScript, production build |
| `npm run security:scan` | Scan trackable files, the browser bundle and local evidence for secrets and prohibited paths |
| `npm run verify` | Everything above in order. Exit 0 passed, 2 partial (write-path tests blocked because network isolation is not verified), 1 failed |

The integration and browser tests start their own Gateway on ports 8090 and 8091 with a temporary
store. Their write and persistence phases run only when network isolation is verified; otherwise they
are reported as BLOCKED, not as passed. Test reports (`playwright-report/`, `test-results/`,
`logs/evidence/`) are git-ignored.

## Repository structure

```
services/fieldwork/        Backend package hosted by the Gateway (plain CommonJS, no dependencies)
  index.js                   FieldworkService (read, preview) and FieldworkOperations (changes): the whole contract
  src/calculations.js        Pure, deterministic calculation engine
  src/rules.js               Provisional thresholds and policies, in one place
  src/performance.js         Project, vendor and portfolio views
  src/analytics.js           Survey performance, quota, vendor and quality intelligence, forecast
  src/recovery.js            Deterministic recovery options and scenario simulation
  src/actions.js             Operator-approved internal recovery actions
  src/ingest.js, csv.js      Registration, snapshots, CSV import, soft launch review, stage changes
  src/store.js               File-backed store: modes, atomic save, lock, backup, audit hash chain
  src/auth.js                Verification of signed operator grants
  tools/                     Seed generator, reset and store-generation tools
  data/seed.json             Test fixture (reference time 3 December 2026, 09:00 UTC)
  data/demo-seed.json        Demo workspace seed (same story, reference time 5 December 2026, 05:00 UTC)
web/                       Next.js 16 dashboard
  lib/server/                Server-only: generated Graft client, MCP probe, session, CSRF, grant signing
  lib/copilot/               Copilot engine, tool allowlist, invocation guard, validation, mock planner
scripts/                   Gateway lifecycle, dev, test runner, verify, secret scan, network check, operator setup
tests/                     unit/, integration/ (real Gateway), e2e/ (Playwright), live/ (optional, paid)
docs/                      Product, architecture, business rules, GraftCode, testing, progress, demo
```

## Known limitations

- **Local, single-user MVP** on synthetic data; not deployed, no multi-user accounts.
- **Live AI is validated on one case only.** The demonstration runs in mock mode.
- **Thresholds are provisional** configurable product defaults, not industry standards
  ([docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md)).
- **Projections are illustrative** constant-pace estimates, not forecasts or guarantees. The
  lowest-known-cost recovery candidate is a heuristic, not a proven optimum.
- **The Gateway has no authentication** and listens on all interfaces; safe saving depends on a
  verified firewall block.
- **The audit trail is local**, not externally anchored.
- **The Gateway needs internet access to start.**
- **External decisions are not tracked**: client, vendor and commercial approvals stay pending in the
  application.
- **Windows only** as developed and tested (native `gg.exe`).

## Future roadmap

Possible next steps, not yet built:

- Broader live-model evaluation (more cases, portfolio questions, stale data, extension scenarios)
  before relying on live mode.
- Connectors that read fieldwork progress directly from survey platforms and vendor feeds.
- Tracking external decisions (client, vendor, commercial) alongside internal actions.
- Multi-user roles, hosted deployment and an externally anchored audit trail.
- Joint quota feasibility from interlocked or respondent-level data.

## About the builder

QuotaPilot AI was designed and built by **[Garvit Mathur](https://github.com/tymepas)**, a Market
Research Project Manager with over five years of professional experience. It comes from day-to-day
work on sample-only fieldwork: tracking quotas and delivery timelines, coordinating vendors and their
capacity, and spotting operational risk early enough to act. The product rules (unknown stays
unknown, quotas never summed across groups, only confirmed capacity relied on, a person decides)
reflect that practice. The project was developed with AI-assisted coding tools, with product
decisions, domain rules and review by the builder.

## Acknowledgements

- **EtriqAI Developers** for organising the Build Without APIs AI Hackathon, held at the Paytm Office,
  Noida.
- **GraftCode** for GraftCode Gateway, the generated Graft client and native MCP.
- The open-source projects this builds on, including Next.js, React, Tailwind CSS, Recharts, Zod,
  Vitest, Playwright and the OpenAI Agents SDK.

## Documentation

| Document | Contents |
|---|---|
| [Product requirements](docs/PRODUCT_REQUIREMENTS.md) | Scope and users |
| [Architecture](docs/ARCHITECTURE.md) | Components and data flow |
| [Data model](docs/DATA_MODEL.md) | Store schema |
| [Business rules](docs/BUSINESS_RULES.md) | Calculations, policies and approved business decisions |
| [GraftCode integration](docs/GRAFTCODE_INTEGRATION.md) | Gateway, generated client, MCP, network exposure |
| [Testing strategy](docs/TESTING_STRATEGY.md) | Test layers and what they prove |
| [Phase 2 analytics](docs/PHASE2_ANALYTICS.md) | Analytics and recovery simulation |
| [Phase 3 AI copilot](docs/PHASE3_AI_COPILOT.md) | Copilot design, guard, validation, live activation |
| [Development progress](docs/DEVELOPMENT_PROGRESS.md) | What was built, tested and merged, including live evaluation L01 |
| [Hackathon readiness](docs/HACKATHON_READINESS.md) | Preflight, demo refresh, publication readiness |
| [Demo script](docs/DEMO_SCRIPT.md) | The three-minute demonstration |
| [Submission content](docs/HACKATHON_SUBMISSION.md) | Submission text |
| [Pitch outline](docs/PITCH_OUTLINE.md) | Pitch structure |
