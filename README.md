# QuotaPilot AI

**Intelligent Market Research Fieldwork Operations Copilot**
*Monitor. Analyse. Anticipate. Recover. Deliver.*

QuotaPilot AI is a decision-support layer for survey fieldwork. It starts when a survey enters
fieldwork: it reads fieldwork progress, calculates delivery position and pace with transparent rules,
and shows a project manager which projects need attention and why.

It does **not** script, host or launch surveys, and it does not replace the survey or panel platform.
Registering a project in QuotaPilot means "start monitoring this fieldwork", nothing more.

Built for the *Build Without APIs* AI Hackathon (5 December 2026). The backend is two plain JavaScript
classes; [GraftCode Gateway](https://graftcode.com) exposes their public methods as a generated typed
client (a "Graft") and as native MCP tools. No REST layer was written.

> **Status: Phases 0 to 4 are complete and merged into `main` (pull requests 1 to 4; the latest
> merge commit is `1f08096`). Phase 3 added the AI Fieldwork Copilot and human-approved internal
> recovery actions ([docs/PHASE3_AI_COPILOT.md](docs/PHASE3_AI_COPILOT.md)); Phase 4 prepared the
> hackathon demonstration ([docs/HACKATHON_READINESS.md](docs/HACKATHON_READINESS.md)). The copilot
> runs in mock mode; live-model quality is unverified (two live evaluations were rejected by
> validation). Not deployed: this is a local, single-user MVP on synthetic data.**
> Saving changes is switched
> on only when the Gateway's network isolation is verified and operator access is set up; the write
> and persistence paths were verified end to end against a real Gateway. See
> [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) for what is implemented, what was
> tested, and what is still open.

## What works today

- **Fieldwork Command Centre** (`/`): portfolio KPIs, project health distribution, next deadlines and a
  prioritised project table, all computed by the backend. The share of the totals that comes from
  stale data is stated beside them.
- **Project Monitoring** (`/projects`, `/projects/QP-2602`): observed delivery, required versus observed
  pace, an illustrative constant-pace projection, every risk rule that fired with its evidence, what
  data is available / not reported / not tracked, quality (confirmed rejections and pending review),
  incidence under a named policy, quota groups (marginal and interlocked, never added together),
  vendors and stated capacity, fieldwork stage and soft launch review, schedule in UTC and in the
  project's time zone, snapshot history (observed at source versus recorded here) and change history.
- **Workspace and clock indicator**: every page says which workspace and which clock its figures come
  from (demo workspace on a fixed reference clock, test, or operational on the system clock), whether
  this instance accepts changes, and who is signed in.
- **Changes** (operator sign-in required). Preview, then confirm: register a project for monitoring
  (`/projects/new`), record a snapshot or an explicit correction (`/projects/QP-2601/snapshots/new`),
  import CSV files from five templates (`/import`). A preview is validated and recalculated by the
  backend and saves nothing. Confirming saves exactly what was previewed: the server refuses a
  confirmation whose data differs from the preview, comes from another session, is older than ten
  minutes, was already used, or follows a change to the data. Single-step forms on the project page: record a soft launch decision and
  a fieldwork stage change. **Saving is available only on a Gateway whose network isolation is
  verified** (see "Saving changes" below).
- **Change history**: every saved change is one audit event with the operator, time, operation and a
  before/after summary, in a hash-chained local trail. A request that repeats something already
  stored (the same snapshot, the same CSV file) saves nothing and is recorded as a repeat, not as a
  second change.
- **Strict input**: a field or CSV column the backend does not know is refused with a message that
  names it, never silently dropped.
- **Genuine connectivity status**: the header indicator makes a real generated-Graft call and a real MCP
  `tools/list` on every check. If the Gateway is down the app says so and shows no figures.
- **Analytics and recovery simulation** (Phase 2): survey performance, quota intelligence, vendor
  intelligence, quality, an explainable baseline forecast and a read-only, deterministic recovery
  simulator (`/projects/QP-2602/performance`, `/quotas`, `/vendors`, `/quality`, `/recovery`,
  `/vendors`, `/recovery`). See [docs/PHASE2_ANALYTICS.md](docs/PHASE2_ANALYTICS.md).
- **AI Fieldwork Copilot** (`/copilot`, Phase 3): ask about delivery risk for the portfolio or one
  project. It reads ten read-only fieldwork tools through the Gateway's native MCP endpoint with the
  OpenAI Agents SDK, shows the evidence behind every finding, evaluates recovery scenarios with the
  deterministic simulator, and prepares editable communication drafts that it never sends. In the
  default **mock mode no language model is called**: a deterministic planner runs the real tools.
- **Human-approved recovery actions** (`/actions`, Phase 3): the copilot can propose an internal
  follow-up; only a signed-in operator can review it, confirm or reject it, and track it. A recorded
  action is an internal record: it changes no deadline, quota, commitment or budget, and external
  decisions stay pending.
- **32 backend methods**, each available as a Graft method and an MCP tool: 21 read and 4 preview
  (`FieldworkService`) and 7 that change data (`FieldworkOperations`). The seven need a signed operator
  grant that only the web server can issue.
- **Deterministic synthetic dataset**: 8 fictional projects, 52 snapshots, quota and vendor
  observations, one scenario each (healthy, deadline shortfall, declining incidence, quota imbalance,
  quality rejections, stale data, soft launch, completed).

Every module in the navigation is operational. Phase 4 adds no product scope: it prepares the
hackathon demonstration (see [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) and
[docs/HACKATHON_READINESS.md](docs/HACKATHON_READINESS.md)).

## Architecture in one picture

```
Browser ──HTTP──▶ Next.js 16 server (web/), bound to 127.0.0.1
                    │  operator session + CSRF; signs single-use grants (Ed25519)
                    │  generated Graft client  @graft/npm-quotapilot-fieldwork
                    │  ws://127.0.0.1:80/ws
                    ▼
              GraftCode Gateway 1.5.1 (gg.exe, native Windows, embedded Node.js 22)
                    │  loads services/fieldwork (CommonJS)
                    ▼
              FieldworkService     read + preview + analytics/simulation (read-only) ─┐
              FieldworkOperations  changes (grant)  ─┴─ calculations.js (pure) ── JSON store + audit trail
                    ▲
MCP clients ──HTTP──┘  http://127.0.0.1:81/mcp   (the same 32 methods as MCP tools)
```

The browser never talks to the Gateway and never sees a credential. All figures are calculated once,
in the backend. The Gateway itself has no authentication and listens on all network interfaces, which
is why changes need a grant and a verified firewall block. Details:
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Prerequisites

- Windows 10/11, Node.js 22 or later (developed on 24.20), npm 10+.
- `gg.exe` (GraftCode Gateway) in the repository root. It is git-ignored. Version 1.5.1 was used.
  Get it from GraftCode (`iwr grft.dev/get/gg | iex` in the repository root, per GraftCode's instructions).
- A GraftCode project key from <https://portal.graftcode.com>.
- Microsoft Edge (already on Windows) for the Playwright tests. No browser download is needed.
- Ports 80 and 81 free (Gateway) and 3000 (dashboard); 8090, 8091, 3100 and 3101 for the automated
  tests. Ports are configurable, see `.env.example`.

## Setup

```powershell
Copy-Item .env.example .env
```

Put your real `GC_PROJECT_KEY` in `.env` (never commit it), then:

```powershell
npm install
```

`npm install` resolves the generated client `@graft/*` from the project's GraftCode registry through
the scoped entry in `.npmrc`; everything else comes from the public npm registry. If you use a
different GraftCode project, start the Gateway and run `npm run graft:sync` to repoint it.

Coming from Phase 0: the demo workspace file written by Phase 0 uses the old data format and is refused
(`DATA_SCHEMA_UNSUPPORTED`). Restore the demo workspace to the synthetic seed once (the current file is
backed up beside it first):

```powershell
npm run demo:reset -- --confirm
```

## Run

```powershell
npm run dev
```

This starts the Gateway if it is not running, waits until it answers, then starts the dashboard at
<http://127.0.0.1:3000> (loopback only). The Gateway keeps running afterwards:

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

**Before a demonstration**, follow the preflight in
[docs/HACKATHON_READINESS.md](docs/HACKATHON_READINESS.md), section 5. The Gateway contacts
GraftCode's service when it starts (it ran fine offline once started, as observed; an offline start is
unverified), so start it while online and leave it running.

## Saving changes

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

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Gateway (if needed) + Next.js dev server on 127.0.0.1 |
| `npm run gateway:start` / `gateway:stop` / `gateway:status` | Manage the local Gateway. Start is refused if ports are busy; stop only ever stops the process this project started |
| `npm run gateway:run` | Run the Gateway in the foreground |
| `npm run graft:sync` | Install the generated Graft client using the install command the Gateway printed |
| `npm run network:check` | Report the Gateway's network exposure and whether changes may be enabled. Changes nothing |
| `npm run operator:set-code` | Set up operator access with an access code you choose at a hidden prompt (recommended) |
| `npm run operator:init` | Create or rotate the local operator access material in `.quotapilot/` with a generated access code |
| `npm run demo:reset -- --confirm` | Restore the demo workspace to the synthetic seed, after backing up the current file |
| `npm run data:reset` | Reset an isolated **test** store only (used by the test runner). Refused for the demo and operational stores |
| `npm run data:build-seed` | Regenerate `services/fieldwork/data/seed.json` from the deterministic generator |
| `npm run test:unit` | Vitest unit tests: calculation engine, rules, model, CSV, ingestion, store, grants, service envelope, web formatting and contract |
| `npm run test:integration` | Tests against a real, isolated test Gateway: generated Graft + native MCP |
| `npm run test:e2e` | Build, then Playwright (desktop, mobile, Gateway-down) against the isolated test Gateway |
| `npm run store:rotate-generation -- --confirm` | Last step of a store restore: gives the store a new generation so approvals issued before the restore are refused. Changes nothing else |
| `npm run eval:live -- --confirm-paid-run` | OPTIONAL, PAID, not part of `verify`: live-model evaluation of the copilot. Refuses to run without explicit activation (see docs/PHASE3_AI_COPILOT.md, "Live activation") |
| `npm run lint` / `typecheck` / `build` | ESLint, TypeScript, production build |
| `npm run security:scan` | Scan trackable files, the browser bundle and local evidence for secrets and prohibited paths |
| `npm run verify` | Everything above in order. Exit 0 passed, 2 partial (write-path tests blocked because network isolation is not verified), 1 failed |

The integration and browser tests start their own Gateway on ports 8090 and 8091 with a temporary
store and never touch the demo workspace. Their write and persistence phases run only when network
isolation is verified; otherwise they are reported as BLOCKED, not as passed.

Test reports: `playwright-report/` (HTML), `test-results/` (failure screenshots and traces),
`test-results/screenshots/` (desktop and mobile reference screenshots), `logs/evidence/` (integration
evidence, test-run summaries and the last verify summary). All are git-ignored.

## Repository layout

```
services/fieldwork/     Backend package hosted by the Gateway (plain CommonJS, no dependencies)
  index.js                FieldworkService (read, preview) and FieldworkOperations (changes): the whole contract
  src/calculations.js     Pure, deterministic calculation engine
  src/rules.js            Provisional thresholds and policies, in one place
  src/performance.js      Composes calculations into project, vendor and portfolio views
  src/model.js            Data model, limits and validation
  src/ingest.js           Registration, snapshots, CSV import, soft launch review, stage changes
  src/csv.js              CSV parsing and the five import templates
  src/store.js            File-backed store: modes, atomic save, lock, backup, audit hash chain
  src/auth.js             Verification of signed operator grants
  src/timezones.js        Fixed list of accepted time-zone names
  tools/                  Seed generator and reset tool
  data/seed.json          Committed deterministic synthetic dataset
web/                    Next.js 16 dashboard (App Router, Tailwind 4, Recharts, Zod)
  lib/server/             Server-only: generated Graft client, MCP probe, session, CSRF, grant signing
scripts/                Gateway lifecycle, dev, test runner, verify, secret scan, network check, operator setup
tests/unit/             In-process contract and authorisation tests (no Gateway)
tests/integration/      Real-Gateway tests     tests/e2e/   Playwright tests
docs/                   Product, architecture, data model, business rules, GraftCode, testing, progress
```

## Important notes

- **All data is synthetic.** Clients, projects, vendors and figures are fictional.
- **Thresholds are provisional.** Risk rules and policies are transparent, configurable product
  defaults, not industry standards. The policies approved by the product owner are listed in
  [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md).
- **Projections are illustrative.** The baseline projection assumes the recent pace continues unchanged.
  It is not a forecast or a guarantee.
- **Unknown stays unknown.** Missing data is shown as "—", "Not reported", "Not tracked" or
  "Not provided", never as zero, and never makes a project look on track.
- **The Gateway is not bound to localhost and has no authentication.** It listens on all network
  interfaces. Reads are open to anything that can reach it; changes additionally need a signed grant
  and are enabled only behind a verified firewall block. See "Network exposure" in
  [docs/GRAFTCODE_INTEGRATION.md](docs/GRAFTCODE_INTEGRATION.md).
- **The audit trail is local.** It is a hash-chained file beside the data. It detects edits, deletions
  and reordering made outside the application. It is not externally anchored: someone with
  administrator access to the machine can rewrite the whole store, trail included, and no check here
  can detect that.
- **Live AI is not validated.** `AI_MODE=mock` is the default: the copilot then runs a deterministic
  planner and calls no model. The live OpenAI path exists and reads `OPENAI_API_KEY` only when
  `AI_MODE=openai`, `OPENAI_MODEL` and `AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS` are all set in the
  web server's environment. Two authorised live evaluations (L01, 4 December 2026) reached the model,
  ran only read-only tools, and had their answers rejected by validation (each fell back to evidence
  only). The output contract was then redesigned so the model no longer copies the simulator's
  result; live-model quality remains unverified (see "Live evaluation L01" in
  [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md)). The provider client makes no
  automatic retry. A bounded live smoke test awaiting approval is in
  [docs/HACKATHON_READINESS.md](docs/HACKATHON_READINESS.md), section 3.

## Documentation

[Product requirements](docs/PRODUCT_REQUIREMENTS.md) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Data model](docs/DATA_MODEL.md) ·
[Business rules](docs/BUSINESS_RULES.md) ·
[GraftCode integration](docs/GRAFTCODE_INTEGRATION.md) ·
[Testing strategy](docs/TESTING_STRATEGY.md) ·
[Phase 2 analytics](docs/PHASE2_ANALYTICS.md) ·
[Phase 3 AI copilot](docs/PHASE3_AI_COPILOT.md) ·
[Development progress](docs/DEVELOPMENT_PROGRESS.md) ·
[Hackathon readiness](docs/HACKATHON_READINESS.md) ·
[Demo script](docs/DEMO_SCRIPT.md) ·
[Submission content](docs/HACKATHON_SUBMISSION.md) ·
[Pitch outline](docs/PITCH_OUTLINE.md)
