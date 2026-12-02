# QuotaPilot AI: instructions for Claude Code

Project-authored. Read this before changing anything. Detailed context lives in `docs/`.

## What this is

A fieldwork operations copilot for market research. It monitors surveys that are **already in
fieldwork**. It never scripts, hosts, creates or launches a survey; "registering a project" only means
"start monitoring". Do not write UI text or code that suggests otherwise.

Current state: **Phase 0 complete** (read-only vertical slice on synthetic data). Check
`docs/DEVELOPMENT_PROGRESS.md` before starting work, and update it when you finish.

## Architecture rules (do not break these)

1. **The backend is the only place numbers are calculated.** `services/fieldwork/src/calculations.js`
   is pure and deterministic. The web app formats values; it never recomputes them.
2. **The backend is a plain class.** `services/fieldwork/index.js` exports `FieldworkService` with
   static methods. No web framework, routes, or MCP code there. GraftCode Gateway exposes the methods.
3. **The web app reaches the backend only through the generated Graft client**, from server code in
   `web/lib/server/`. Never import `services/fieldwork` into `web/`. Never add a REST endpoint as a
   substitute for a backend method. `web/app/api/health/route.ts` is a thin connectivity probe, not a contract.
4. **Gateway contract shape (observed on Gateway 1.5.1 with a JavaScript module):** arguments and
   return values are `string | integer | number`, all arguments required. Structured results cross as
   JSON text envelopes `{ ok, data, meta }` or `{ ok: false, error: { code, message }, meta }`. The first
   JSDoc sentence becomes the MCP tool description; `@param` text becomes the schema description.
5. **Never invent GraftCode package names, registry URLs, imports or config names.** Copy them from the
   Gateway log, `http://127.0.0.1:81/npm`, or `http://127.0.0.1:81/libraries`. Never hand-edit
   `node_modules/@graft/*`.
6. After changing a public method signature: restart the Gateway, run `npm run graft:sync`, then update
   `web/lib/schemas.ts` and the integration tests.

## Business rules (do not break these)

- Unknown stays unknown: use `null`, never `0`, for missing data. The UI shows "—" or "Not reported".
- Net valid completes = gross completes − confirmed rejections. It can fall between snapshots; show that.
- Never divide by zero; never report negative net valid or outstanding sample.
- A project is never "on track" merely because data is missing or stale.
- Observed figures and projections are labelled separately. The projection is an illustrative
  constant-pace estimate, never a forecast or guarantee.
- Never sum quota cells across overlapping quota dimensions.
- Thresholds in `src/rules.js` are **provisional**. Do not describe them as industry standards. The
  incidence definition is a provisional candidate. Open questions: `docs/BUSINESS_RULES.md`.
- All data is synthetic and must stay labelled as such.

## Security rules

- Never print, log, copy or commit the contents of `.env`. Check presence by name only.
- Secrets go to the Gateway through its process environment only (see `scripts/gateway.mjs`), never on
  a command line, never to the web app, never with a `NEXT_PUBLIC_` prefix.
- `.npmrc` may hold only the unauthenticated scoped registry line. Never add tokens to it.
- `AI_MODE=mock` is the default. No paid model call without the product owner's explicit approval.
- **No write method may be added to `FieldworkService` until an authorisation boundary exists.** The
  Gateway has no authentication, listens on all network interfaces, and publishes every public method
  as an MCP tool. See "Network exposure" in `docs/GRAFTCODE_INTEGRATION.md`.
- Tests reset the runtime data store to the seed. Never point tests at operational data.
- Run `npm run security:scan` before any commit.
- Do not create a remote, push, or deploy unless the product owner asks.

## Working conventions

- Windows, PowerShell primary. Node 22+. npm workspaces: root, `services/fieldwork`, `web`.
- Backend: CommonJS, no dependencies, JSDoc types. Web: TypeScript strict, Next.js 16 App Router,
  Tailwind 4, server components by default.
- Stable `data-testid` attributes are part of the test contract; keep them when restyling.
- Colours: navy / slate / teal. Status is always icon + label, never colour alone.
- Tests must not be weakened, skipped or retried to go green. A mock-only test is never called an
  integration test.
- Ports: Gateway WebSocket 80, Gateway HTTP/MCP 81, dashboard 3000, e2e 3100/3101. Check a port is free
  before using it and never stop a process this project did not start.

## Commands

`npm run dev` · `npm run gateway:start|stop|status` · `npm run graft:sync` · `npm run data:reset` ·
`npm run test:unit` · `npm run test:integration` · `npm run test:e2e` · `npm run lint` ·
`npm run typecheck` · `npm run build` · `npm run security:scan` · `npm run verify`

`npm run verify` must pass before work is reported as done.

## GraftCode's own assistant rules

GraftCode's official Claude Code rules are kept unmodified in `docs/vendor/graftcode-rules/` for
reference (see the README there). Read the TypeScript/Next.js rule before changing the Gateway
contract or hosting. Where they differ from this file or from behaviour recorded in
`docs/GRAFTCODE_INTEGRATION.md` (they were written against Gateway 1.3.0), this file and the observed
behaviour win.
