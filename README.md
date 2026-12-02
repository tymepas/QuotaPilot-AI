# QuotaPilot AI

**Intelligent Market Research Fieldwork Operations Copilot**
*Monitor. Analyse. Anticipate. Recover. Deliver.*

QuotaPilot AI is a decision-support layer for survey fieldwork. It starts when a survey enters
fieldwork: it reads fieldwork progress, calculates delivery position and pace with transparent rules,
and shows a project manager which projects need attention and why.

It does **not** script, host or launch surveys, and it does not replace the survey or panel platform.
Registering a project in QuotaPilot means "start monitoring this fieldwork", nothing more.

Built for the *Build Without APIs* AI Hackathon (5 December 2026). The backend is a plain JavaScript
class; [GraftCode Gateway](https://graftcode.com) exposes its public methods as a generated typed
client (a "Graft") and as native MCP tools. No REST layer was written.

> **Status: Phase 0 complete (working vertical slice, read-only, synthetic data).**
> See [docs/DEVELOPMENT_PROGRESS.md](docs/DEVELOPMENT_PROGRESS.md) for what is implemented, tested and still planned.

## What works today

- **Fieldwork Command Centre** (`/`): portfolio KPIs, project health distribution, next deadlines and a
  prioritised project table, all computed by the backend.
- **Project Monitoring** (`/projects`, `/projects/QP-2602`): observed delivery, required versus observed
  pace, an illustrative constant-pace projection, every risk rule that fired, a delivery trend chart
  drawn from the real snapshots, traffic outcomes, quota cells and snapshot history.
- **Genuine connectivity status**: the header indicator makes a real generated-Graft call and a real MCP
  `tools/list` on every check. If the Gateway is down the app says so and shows no figures.
- **Six read-only backend methods**, each available as a Graft method and an MCP tool with identical results.
- **Deterministic synthetic dataset**: 8 fictional projects, 52 snapshots, one scenario each
  (healthy, deadline shortfall, declining incidence, quota imbalance, quality rejections, stale data,
  soft launch, completed).

The other six modules (Survey Performance, Quota Intelligence, Vendor Intelligence, Recovery Engine,
AI Fieldwork Copilot, Communication and Action Centre) are **planned** and appear in the navigation
labelled as such.

## Architecture in one picture

```
Browser ──HTTP──▶ Next.js 16 server (web/)
                    │  generated Graft client  @graft/npm-quotapilot-fieldwork
                    │  ws://127.0.0.1:80/ws
                    ▼
              GraftCode Gateway 1.5.1 (gg.exe, native Windows, embedded Node.js 22.18)
                    │  loads services/fieldwork (CommonJS)
                    ▼
              FieldworkService  ── calculations.js (pure) ── data/fieldwork.json
                    ▲
MCP clients ──HTTP──┘  http://127.0.0.1:81/mcp   (same six methods as MCP tools)
```

The browser never talks to the Gateway and never sees a credential. All figures are calculated once,
in the backend. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Prerequisites

- Windows 10/11, Node.js 22 or later (developed on 24.20), npm 10+.
- `gg.exe` (GraftCode Gateway) in the repository root. It is git-ignored. Version 1.5.1 was used.
  Get it from GraftCode (`iwr grft.dev/get/gg | iex` in the repository root, per GraftCode's instructions).
- A GraftCode project key from <https://portal.graftcode.com>.
- Microsoft Edge (already on Windows) for the Playwright tests. No browser download is needed.
- Ports 80 and 81 free (Gateway) and 3000 (dashboard). Ports are configurable, see `.env.example`.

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

## Run

```powershell
npm run dev
```

This starts the Gateway if it is not running, waits until it answers, then starts the dashboard at
<http://localhost:3000>. The Gateway keeps running afterwards:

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

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Gateway (if needed) + Next.js dev server |
| `npm run gateway:start` / `gateway:stop` / `gateway:status` | Manage the local Gateway. Start is refused if ports are busy; stop only ever stops the process this project started |
| `npm run gateway:run` | Run the Gateway in the foreground |
| `npm run graft:sync` | Install the generated Graft client using the install command the Gateway printed |
| `npm run data:reset` | Rebuild the runtime data store from the deterministic seed |
| `npm run test:unit` | Vitest unit tests: calculation engine, service envelope, formatting |
| `npm run test:integration` | Tests against the real Gateway: generated Graft + native MCP |
| `npm run test:e2e` | Build, then Playwright (desktop, mobile, Gateway-down) |
| `npm run lint` / `typecheck` / `build` | ESLint, TypeScript, production build |
| `npm run security:scan` | Scan trackable files, the browser bundle and local evidence for secrets |
| `npm run verify` | Everything above in order; non-zero exit on any failure |

Test reports: `playwright-report/index.html` (HTML), `test-results/` (failure screenshots and traces),
`test-results/screenshots/` (desktop and mobile reference screenshots), `logs/evidence/` (integration
evidence and the last verify summary). All are git-ignored.

## Repository layout

```
services/fieldwork/     Backend package hosted by the Gateway (plain CommonJS, no dependencies)
  index.js                FieldworkService: the six public methods (the whole contract)
  src/calculations.js     Pure, deterministic calculation engine
  src/rules.js            Provisional risk thresholds, in one place
  src/performance.js      Composes calculations into project and portfolio views
  src/dataset.js          Loads and validates the JSON data store
  tools/                  Seed generator and data reset
  data/seed.json          Committed deterministic synthetic dataset
web/                    Next.js 16 dashboard (App Router, Tailwind 4, Recharts, Zod)
  lib/server/             Server-only Gateway access (generated Graft client, MCP probe)
scripts/                Gateway lifecycle, dev, verify, secret scan, Graft sync
tests/integration/      Real-Gateway tests     tests/e2e/   Playwright tests
docs/                   Product, architecture, data model, business rules, GraftCode, testing, progress
```

## Important notes

- **All data is synthetic.** Clients, projects and figures are fictional.
- **Thresholds are provisional.** Risk rules are transparent starting values, not industry standards.
  Open business questions are listed in [docs/BUSINESS_RULES.md](docs/BUSINESS_RULES.md).
- **Projections are illustrative.** The baseline projection assumes the recent pace continues unchanged.
  It is not a forecast or a guarantee.
- **No authentication yet, and the Gateway is not bound to localhost.** It listens on all network
  interfaces; keep it behind the host firewall. See "Network exposure" in
  [docs/GRAFTCODE_INTEGRATION.md](docs/GRAFTCODE_INTEGRATION.md). No write method may be exposed before this is addressed.
- **No AI model is called in Phase 0.** `AI_MODE=mock` is the default and `OPENAI_API_KEY` is not read by any code.

## Documentation

[Product requirements](docs/PRODUCT_REQUIREMENTS.md) ·
[Architecture](docs/ARCHITECTURE.md) ·
[Data model](docs/DATA_MODEL.md) ·
[Business rules](docs/BUSINESS_RULES.md) ·
[GraftCode integration](docs/GRAFTCODE_INTEGRATION.md) ·
[Testing strategy](docs/TESTING_STRATEGY.md) ·
[Development progress](docs/DEVELOPMENT_PROGRESS.md)
