# Architecture

## Overview

```
┌──────────┐  HTTP   ┌───────────────────────────────┐
│ Browser  │────────▶│ Next.js 16 server  (web/)     │
└──────────┘         │  server components            │
                     │  lib/server/fieldwork.ts      │
                     │   └ generated Graft client    │
                     │  lib/server/mcp.ts (probe)    │
                     └──────┬───────────────┬────────┘
              ws://127.0.0.1:80/ws   http://127.0.0.1:81/mcp
                     ┌──────▼───────────────▼────────┐
                     │ GraftCode Gateway 1.5.1       │
                     │ gg.exe, embedded Node.js 22.18│
                     └──────────────┬────────────────┘
                                    │ loads CommonJS package
                     ┌──────────────▼────────────────┐
                     │ services/fieldwork            │
                     │  index.js  FieldworkService   │
                     │  src/performance.js           │
                     │  src/calculations.js (pure)   │
                     │  src/rules.js                 │
                     │  src/dataset.js ─ data/*.json │
                     └───────────────────────────────┘
        Other MCP clients (later: AI copilot) ──▶ http://127.0.0.1:81/mcp
```

Three processes: the browser, the Next.js server, and the Gateway (which hosts the backend inside its
own Node.js runtime). Nothing else. No database, no REST layer, no message bus.

## Components

### Backend: `services/fieldwork` (CommonJS, zero dependencies)

| File | Responsibility |
|---|---|
| `index.js` | `FieldworkService`: six public static read-only methods. Validates input, resolves the reference clock, wraps every result in the JSON envelope. This is the entire contract. |
| `src/calculations.js` | Pure functions: net valid, remaining, completion, rejection rate, remaining time, required pace, observed pace, baseline projection, freshness, candidate incidence, risk classification. No I/O, no clock, no globals. |
| `src/rules.js` | All thresholds, frozen, versioned (`phase0-provisional-1`). |
| `src/performance.js` | Composes calculations into project performance, project summaries, the prioritised list and the portfolio overview. |
| `src/dataset.js` | Reads and validates the JSON store on every call (runtime store, falling back to the committed seed). |
| `tools/build-seed.js`, `tools/reset-data.js` | Deterministic seed generator (seed 20261205) and runtime-store reset. |

It is plain JavaScript because that is what the Gateway's embedded Node.js runtime loads directly, with
no build step. Types are documented with JSDoc. Input is validated in `index.js`; the response shape is
validated with Zod on the consuming side.

### Gateway: `gg.exe` (GraftCode Gateway 1.5.1, native Windows)

Started by `scripts/gateway.mjs` with
`gg.exe .\services\fieldwork\package.json --port 80 --httpPort 81 --gatewayName quotapilot-ai`.
The project key is supplied only through the child process environment. The Gateway analyses the
package, publishes a generated client package to the project's registry, and serves:

- WebSocket `ws://127.0.0.1:80/ws` for generated Graft calls;
- HTTP `http://127.0.0.1:81`: `/status`, `/mcp` (Streamable HTTP MCP), `/GV` (Vision UI), `/npm`, `/libraries`.

See [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md).

### Web: `web/` (Next.js 16.5, React 19, Tailwind 4, Recharts, Zod, TypeScript 6)

| Path | Responsibility |
|---|---|
| `lib/server/fieldwork.ts` | The only code that calls the backend. Configures the generated client (`GraftConfig.host`, stateless), applies an 8 s timeout, parses the JSON envelope and validates it with Zod. Maps failures to `GatewayUnavailableError`, `BackendError`, `ContractError`. |
| `lib/server/mcp.ts` | Real MCP `initialize` + `tools/list` over HTTP, used only for the connectivity indicator. |
| `lib/schemas.ts` | Zod schemas and inferred types for every backend payload. |
| `lib/format.ts` | Display formatting only (counts, percentages, dates, "—" for unknown). No calculation. |
| `app/page.tsx`, `app/projects/**` | Server components. Fetch on every request (no caching), render data or an error panel. |
| `app/api/health/route.ts` | Thin probe: one Graft call plus the MCP probe; 200 or 503. |
| `components/` | Presentational components. Two are client components: navigation (mobile menu) and the connection indicator (polls `/api/health` every 30 s); the chart is a client component because Recharts needs the DOM. |

### Scripts: `scripts/`

`gateway.mjs` (start, stop, status, run), `dev.mjs`, `graft-sync.mjs`, `verify.mjs`,
`scan-secrets.mjs`, `lib/env.mjs` (reads `.env` without exporting it, masks secrets in logs).

## Request flow: opening the Command Centre

1. Browser requests `/`.
2. The server component calls `getPortfolioOverview()` and `listProjects()` in `lib/server/fieldwork.ts`.
3. The generated client sends each call over the WebSocket to the Gateway.
4. The Gateway invokes `FieldworkService.getPortfolioOverview()` in its Node.js runtime. The method
   loads the dataset, resolves "now", runs the calculation engine and returns JSON text.
5. The web server parses and validates the envelope, then renders HTML.
6. In the browser, the connection indicator calls `/api/health`, which repeats a real Graft call and an
   MCP `tools/list`.

If step 3 fails, the page renders the "Fieldwork backend is not reachable" panel and nothing else.

## Material decisions

| Decision | Choice | Why | Trade-off |
|---|---|---|---|
| Where the Graft client runs | Next.js **server** | Security boundary: the browser gets HTML only, no Gateway address, no credential path. Works with the Gateway bound locally. | Browser-direct Graft invocation was **not attempted**; it would need the Gateway reachable from the browser and CORS/HTTP2 settings. |
| Result shape | JSON text envelope | The Gateway typed this JavaScript module's values as string/integer/number. One envelope gives the Graft client and MCP tools byte-identical results and explicit error codes. | Not the typed-DTO style GraftCode recommends. Moving the producer to TypeScript DTOs is an open option. |
| Backend language | Plain CommonJS JavaScript | Loaded directly by the Gateway, no build step, no dependencies to resolve in its runtime. | No compile-time types in the backend; compensated by 100+ unit tests and Zod at the boundary. |
| Storage | JSON file read on every call | Phase 0 is read-only with eight projects. No database needed. | Not suitable for writes or concurrency; revisit when ingestion arrives. |
| Clock | Dataset reference time by default | Deterministic demo and tests; "now" is 2026-12-03T09:00Z. | A real deployment must set `QUOTAPILOT_CLOCK=system`. |
| Caching | None | Freshness and truthful failure matter more than speed at this size. | Every page view makes backend calls. |
| MCP usage in the web app | Raw `fetch` probe | Only connectivity is needed now. | An MCP SDK / Agents SDK client comes with the AI copilot phase. |
| TypeScript 6.0, ESLint 9 | Not TS 7 / ESLint 10 | `eslint-config-next` and `typescript-eslint` peer ranges. | Upgrade when the tooling supports it. |
| Monorepo | npm workspaces | One install, one lockfile, shared scripts. | None significant. |

## Error model

| Situation | Backend / transport | Web behaviour |
|---|---|---|
| Unknown or malformed project ID | Envelope `ok:false`, `NOT_FOUND` / `INVALID_INPUT` | Not-found state |
| Data store missing or invalid | `DATA_NOT_INITIALISED` / `DATA_UNREADABLE` / `DATA_INVALID` | Error panel with the backend's message |
| Gateway not running | Client connection refused (fails in milliseconds) | "Fieldwork backend is not reachable" panel; indicator "Gateway unreachable"; `/api/health` 503 |
| Response does not match the schema | Zod failure → `ContractError` | Error panel "unexpected response" |
| Unexpected backend exception | `INTERNAL_ERROR` with a generic message | Error panel |

A project page streams (it has a loading boundary), so a not-found result is delivered with HTTP 200
and a `noindex` tag rather than a 404 status. This is Next.js behaviour and acceptable for an internal tool.

## Security boundaries

- Secrets live only in `.env` (git-ignored). `scripts/lib/env.mjs` reads the file itself; values are
  never exported to the shell, printed, or passed as arguments.
- The Gateway child process receives `GC_PROJECT_KEY`; `OPENAI_API_KEY` is removed from its environment.
- Next.js loads env files only from `web/`, which contains none, so the web process never holds a secret.
- Gateway output is masked (key, token part, anything JWT-shaped) before it is written to `logs/gateway.log`.
- The web server reaches the Gateway through `127.0.0.1`. The Gateway itself listens on **all
  interfaces** (1.5.1 has no listen-address option), so whether other machines can reach it depends on
  the host firewall. On the development machine a firewall rule currently allows it; see "Network
  exposure" in [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md).
- **There is no authentication or authorisation anywhere yet.** Every caller that can reach the Gateway
  can call every method, through the Graft or MCP. This is tolerable only because Phase 0 is read-only
  synthetic data, and it must be resolved before any write method is exposed.

## Not built yet

Write methods, authentication, real data ingestion, a database, vendor and recovery logic, the AI
copilot, deployment. See [DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).
