# Architecture

This describes Phase 1 as it exists in the working tree on 3 December 2026 (branch
`feature/phase-1-fieldwork-intelligence`). Phase 0 was a read-only slice. Phase 1 adds a guarded write
surface, explicit runtime modes, file persistence with an audit trail, CSV import, an operator sign-in
boundary in the web app and an isolated test runner.

One fact shapes most of the design: GraftCode Gateway 1.5.1 listens on **all network interfaces**, has
**no authentication**, and publishes every public static method of every exported class as an MCP
tool. Authorisation therefore cannot live in the Gateway. It lives in the backend, on every change.

## Overview

```
┌──────────┐  HTTP   ┌──────────────────────────────────────┐
│ Browser  │────────▶│ Next.js 16 server (web/)             │
└──────────┘         │ bound to 127.0.0.1                   │        .quotapilot/ (git-ignored)
                     │  server components, Server Actions   │◀─reads─ operator record
                     │  lib/server/session.ts, guard.ts     │         session secret
                     │  lib/server/grants.ts (signs grants) │         grant signing key
                     │  lib/server/fieldwork.ts (reads)     │
                     │  lib/server/operations.ts (changes)  │
                     │   └ generated Graft client           │
                     │  lib/server/mcp.ts (probe)           │
                     └──────┬─────────────────┬─────────────┘
              ws://127.0.0.1:80/ws   http://127.0.0.1:81/mcp
                     ┌──────▼─────────────────▼─────────────┐
                     │ GraftCode Gateway 1.5.1              │◀── any other Graft or MCP caller
                     │ gg.exe, embedded Node.js 22.18       │    that can reach ports 80 / 81
                     │ all interfaces, no authentication    │
                     └──────────────────┬───────────────────┘
                                        │ loads CommonJS package
                     ┌──────────────────▼───────────────────┐
                     │ services/fieldwork                   │
                     │  index.js  FieldworkService    (14)  │  reads and previews
                     │            FieldworkOperations  (5)  │  changes, grant required
                     │  src/auth.js     verifies grants     │  (holds the public key only)
                     │  src/ingest.js   model.js   csv.js   │
                     │  src/performance.js                  │
                     │  src/calculations.js (pure)          │
                     │  src/rules.js    timezones.js        │
                     │  src/store.js ─ one JSON file:       │
                     │     data + audit trail + used grants │
                     └──────────────────────────────────────┘
```

Three processes: the browser, the Next.js server, and the Gateway (which hosts the backend inside its
own Node.js runtime). No database, no REST layer, no message bus. During automated tests a second
Gateway instance runs on ports 8090 / 8091 against a temporary store; see
[TESTING_STRATEGY.md](TESTING_STRATEGY.md).

The product monitors surveys that are already in fieldwork. "Registering a project" starts monitoring
it. Nothing in this architecture scripts, hosts, creates or launches a survey.

## Components

### Backend: `services/fieldwork` (CommonJS, zero dependencies)

`index.js` exports two plain classes. Their public static methods are the entire contract.

| Class | Methods | Behaviour |
|---|---|---|
| `FieldworkService` | 11 read: `getServiceHealth`, `getPortfolioOverview`, `listProjects`, `getProjectDetails`, `getProjectSnapshots`, `getProjectPerformance`, `getProjectVendors`, `getAuditTrail`, `getRegistrationOptions`, `listImportTemplates`, `getImportTemplate`. 3 preview: `previewProjectRegistration`, `previewSnapshot`, `previewCsvImport` | Never changes data. A preview runs the ingestion code on a throw-away copy and reports what it would do |
| `FieldworkOperations` | 5 write: `registerProject`, `recordSnapshot`, `importCsv`, `recordSoftLaunchReview`, `updateFieldworkStage` | Every method takes its business arguments followed by `grant`. Refused unless the grant verifies for exactly that operation and those arguments |

| File | Responsibility |
|---|---|
| `index.js` | The two classes. Validates input, resolves the clock for the runtime mode, wraps every result in the JSON envelope. `mutate()` verifies the grant before anything is parsed or read, verifies it again under the writer lock against the grants already used, and commits through the store |
| `src/auth.js` | Grant format and verification (Ed25519, audience `quotapilot-fieldwork`, 120 s maximum lifetime, 30 s clock skew, binding hash, single use). `writesEnabled()` reads `QUOTAPILOT_WRITES` and `QUOTAPILOT_GRANT_PUBLIC_KEY`. `createGrant()` exists for tests and tooling that hold a private key; the backend never calls it |
| `src/store.js` | Runtime mode, store location, load and validation, the exclusive writer lock, atomic file replacement, the hash-chained audit trail, used-grant bookkeeping, `resetTestStore` (marked test stores only) |
| `src/model.js` | Schema version 2: field parsing, record normalisation and whole-store validation. Input is strict: a field that is not part of a payload is refused (`UNKNOWN_FIELD`), never dropped. Observation grains (project, quota, vendor, vendor-by-quota) are separate collections and are never added together |
| `src/ingest.js` | Turns a form payload or a CSV file into store changes: `applyRegistration`, `applySnapshot`, `applyCsvImport`, `applySoftLaunchReview`, `applyStageUpdate`. Deterministic; the same function serves preview and commit. All-or-nothing per batch. Identical observations are unchanged, conflicting ones are refused unless submitted as a correction, and a corrected record is kept and marked superseded. Every result carries an event type: `CHANGE` when business data changed, `REPLAY` when an identical request was recognised and nothing changed |
| `src/csv.js` | Strict RFC 4180 parser, five import templates (`project-snapshots`, `quota-observations`, `vendor-allocations`, `vendor-observations`, `vendor-commitments`), limits (256 KB, 2,000 rows), safe CSV output. Headers must match a template exactly; no model is involved in column mapping |
| `src/timezones.js` | Fixed list of accepted IANA time zone names (see "Material decisions") |
| `src/calculations.js` | Pure functions: net valid, respondents still in progress (exact, or an upper bound when an outcome count was not reported), remaining, completion, rejection rate, remaining time, required and observed pace, baseline projection, freshness, incidence by policy, conversion, quality position, over-delivery, quota group view, vendor metrics, commitment summary, risk classification, soft launch findings. No I/O, no clock, no globals |
| `src/rules.js` | All thresholds, frozen, versioned (`phase1-provisional-1`), each with a declared unit. Per-project overrides are validated and resolved here. The thresholds are provisional product policies, not industry standards |
| `src/performance.js` | Composes calculations into project performance, project summaries, the prioritised list, the portfolio overview, vendor views, soft launch evidence and the audit trail view. Pure: the reference time is passed in |
| `src/dataset.js` | Compatibility re-export of `store` and `model` so Phase 0 imports keep working |
| `tools/build-seed.js` | Deterministic synthetic seed generator (seed 20261205) |
| `tools/reset-data.js` | Restores a store to the seed. Resets a marked test store, or the demo workspace with `--demo --confirm` (the current file is backed up first). Never resets the operational store |

It is plain JavaScript because that is what the Gateway's embedded Node.js runtime loads directly, with
no build step. Types are documented with JSDoc. Input is validated in the backend; the response shape is
validated with Zod on the consuming side.

### Gateway: `gg.exe` (GraftCode Gateway 1.5.1, native Windows)

Started by `scripts/gateway.mjs`. Two instances are defined in `scripts/lib/env.mjs`:

| Instance | Ports (WebSocket / HTTP and MCP) | Gateway name | Runtime mode | Pid file and log |
|---|---|---|---|---|
| `demo` (default) | 80 / 81 | `quotapilot-ai` | `demo` or `operational` | `logs/gateway.pid.json`, `logs/gateway.log` |
| `test` | 8090 / 8091 | `quotapilot-ai-test` | always `test` | `logs/gateway.test.pid.json`, `logs/gateway.test.log` |

The launcher passes the runtime mode, the data file and the write decision to the backend through the
Gateway's process environment. The project key is supplied the same way. The Gateway analyses the
package, publishes a generated client package to the project's registry, and serves:

- WebSocket `ws://127.0.0.1:80/ws` for generated Graft calls;
- HTTP `http://127.0.0.1:81`: `/status`, `/mcp` (Streamable HTTP MCP), `/GV` (Vision UI), `/npm`, `/libraries`.

Those addresses are how local callers reach it. The Gateway itself is bound to every interface. See
[GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md).

### Runtime modes

`QUOTAPILOT_MODE` is explicit, set by the launcher, and decides both the store and the clock. Every
response says which mode answered (`meta.mode`, `meta.storeKind`, `meta.clockMode`).

| Mode | Store | Clock used for calculations |
|---|---|---|
| `demo` (default) | Demo workspace `services/fieldwork/data/fieldwork.json`, falling back to the committed seed until the first write (`DEMO_WORKSPACE`) | Fixed: the dataset's own reference time (`DEMO_REFERENCE_TIME`) |
| `test` | A temporary file named by `QUOTAPILOT_DATA_FILE`, in a folder that carries the `.quotapilot-test-store` marker (`TEST_STORE`) | Injected: `QUOTAPILOT_TEST_NOW` (`TEST_CLOCK`) |
| `operational` | `services/fieldwork/data/operational/fieldwork.json`, starting empty (`OPERATIONAL_STORE`) | The system clock (`SYSTEM`) |

Ingestion time (`recordedAt`) and grant expiry always use the real system clock, in every mode.
`getServiceHealth` reports the dataset ID, store kind, mode, clock and whether changes are enabled. It
discloses no file system path.

### Web: `web/` (Next.js 16.5, React 19, Tailwind 4, Recharts, Zod, TypeScript 6)

The dev and production servers are started with `-H 127.0.0.1`: the dashboard holds the operator
session and the grant signing key, so it is not offered to the network.

| Path | Responsibility |
|---|---|
| `lib/server/fieldwork.ts` | Read and preview calls (`FieldworkService`). Configures the generated client once (`GraftConfig.host`, stateless), refuses a host that is not `ws://` or `wss://`, applies an 8 s timeout, parses the JSON envelope and validates it with Zod. Maps failures to `GatewayUnavailableError`, `BackendError`, `ContractError` |
| `lib/server/operations.ts` | The five change calls (`FieldworkOperations`). Each signs a grant for exactly the arguments it is about to send, then makes the generated Graft call with a 20 s timeout |
| `lib/server/grants.ts` | Signs grants with the Ed25519 private key. Same format as `services/fieldwork/src/auth.js`. Lifetime 60 s. A grant is never logged, stored or sent to a browser |
| `lib/server/security.ts` | Reads the local security material (operator record, session secret, signing key) from the security folder. Checks an access code against its salted scrypt hash in constant time |
| `lib/server/previews.ts` | Preview binding. Issues the short-lived, HMAC-signed token for a valid preview and verifies it before a confirmation is signed: same operator session, same operation, same arguments, unchanged store, not used before. Also the queue that runs changes one at a time |
| `lib/server/session.ts` | Sign-in with rate limiting, the HMAC-signed session cookie, the CSRF token, the same-origin check, and `authoriseRequest()`, the gate every state-changing Server Action passes first |
| `lib/server/guard.ts` | `requireOperator()` redirects a page to `/sign-in` when there is no session. `changeAvailability()` asks the backend instance whether it accepts changes |
| `lib/server/config.ts` | Gateway addresses, the security folder, allowed host names, timeouts, session and grant lifetimes. No `NEXT_PUBLIC_` variable |
| `lib/server/errors.ts` | Error classes (including `AccessError`) and `toErrorView()`, which decides what the UI may show |
| `lib/server/paths.ts` | `safeReturnPath()`: only a path inside the application is accepted as a post-sign-in destination |
| `lib/server/mcp.ts` | Real MCP `initialize` + `tools/list` over HTTP, used only for the connectivity indicator |
| `lib/schemas.ts` | Zod schemas and inferred types for every backend payload, including previews, saved results and validation details |
| `lib/format.ts` | Display formatting only (counts, percentages, dates, time zone display, "—" for unknown). No calculation |
| `lib/flow.ts` | The plain state passed between a change form and its Server Actions |
| `app/actions.ts` | Server Actions: sign-in, sign-out, preview and confirm for registration, snapshot and CSV import, and the two directly recorded decisions. The only entry points that can change anything |
| `app/page.tsx`, `app/projects/page.tsx`, `app/projects/[projectId]/page.tsx` | Read pages (Command Centre, Project Monitoring, project detail). Server components, fetched on every request, no sign-in needed. The detail page also shows the soft launch decision and stage forms to a signed-in operator |
| `app/projects/new/page.tsx`, `app/projects/[projectId]/snapshots/new/page.tsx`, `app/import/page.tsx` | Change pages. Each calls `requireOperator()` and renders a `ChangeFlow` |
| `app/sign-in/page.tsx` | Operator sign-in. Says so when operator access has not been set up |
| `app/api/health/route.ts` | Thin probe: one Graft call plus the MCP probe; 200 or 503. Not a contract |
| `components/ChangeFlow.tsx` | Client component for the preview-then-confirm flow, plus `DirectForm` for the two one-step records. Shows only figures the backend returned |
| `components/RuntimeBar.tsx` | Server component rendered on every request: workspace mode and clock, "Changes enabled" or "Read-only", and who is signed in |
| `components/` (others) | Presentational components. Client components: navigation, connection indicator (polls `/api/health` every 30 s), the chart, the form editors |

### Scripts: `scripts/`

| Script | Purpose |
|---|---|
| `gateway.mjs` | `start`, `stop`, `status`, `run`, with `--instance demo\|test` and `--read-only`. Decides the runtime mode and whether changes are enabled |
| `dev.mjs` | Starts the demo Gateway if needed, then Next.js dev on `127.0.0.1`. Tells the web server only where the security folder is |
| `graft-sync.mjs` | Installs the generated client named in the Gateway log (`--instance test` reads the test instance's log) |
| `run-tests.mjs` | Isolated runner for the integration and end-to-end tests: temporary store, temporary security material, test Gateway, three phases |
| `verify.mjs` | Lint, type-check, unit, build, integration, end-to-end, secret scan. Outcome PASSED, PARTIAL or FAILED |
| `network-check.mjs` | Read-only report of the Gateway's network exposure and the firewall remediation |
| `operator-init.mjs` | Creates the local security material in `.quotapilot/`. `npm run operator:set-code` (the same script with `--prompt`) lets the operator choose the access code at a hidden prompt; `npm run operator:init` generates one |
| `scan-secrets.mjs` | Secret-exposure scan |
| `lib/env.mjs` | Reads `.env` without exporting it, masks secrets and grants in logs, instance settings |
| `lib/network.mjs` | `readFirewallState()` reads the effective Windows Firewall policy (the ActiveStore: local rules merged with Group Policy) for this project's `gg.exe`. `evaluateIsolation()` is the pure decision made from that state. `checkIsolation()` combines the two. Nothing here changes the firewall |
| `lib/security.mjs` | Creates and reads the security material, and checks a chosen access code (at least 12 characters, at least six different ones); returns file names, never contents |
| `lib/test-env.mjs` | Creates and destroys the temporary test environment; fingerprints the demo workspace |

## Request flow: a read (opening the Command Centre)

1. Browser requests `/`. No sign-in is needed.
2. The server component calls `getPortfolioOverview()` and `listProjects()` in `lib/server/fieldwork.ts`.
3. The generated client sends each call over the WebSocket to the Gateway.
4. The Gateway invokes `FieldworkService.getPortfolioOverview()` in its Node.js runtime. The method
   loads and validates the store of the current runtime mode, resolves "now" for that mode, runs the
   calculation engine and returns JSON text.
5. The web server parses and validates the envelope, then renders HTML. `RuntimeBar` makes its own
   `getServiceHealth()` call and shows the mode, clock and whether changes are enabled.
6. In the browser, the connection indicator calls `/api/health`, which repeats a real Graft call and an
   MCP `tools/list`.

If step 3 fails, the page renders the "Fieldwork backend is not reachable" panel and nothing else.

## Request flow: a change (recording a snapshot)

1. The operator opens `/projects/<id>/snapshots/new`. `requireOperator()` finds no session and
   redirects to `/sign-in`. The operator enters the access code; `signIn()` checks it against the
   salted scrypt hash and sets the session cookie (HttpOnly, SameSite=Strict, HMAC-signed, 8 hours).
2. The page renders a `ChangeFlow` form that carries a CSRF token bound to the session.
3. **Preview.** The form posts to the Server Action `previewSnapshotAction`. `authoriseRequest()`
   checks, in order: same-origin request to an allowed host name, a valid session, a matching CSRF
   token. The action builds one JSON payload (an empty box stays empty, never zero) and calls
   `FieldworkService.previewSnapshot` through the generated Graft client. The backend validates the
   payload and recalculates on a throw-away copy. Nothing is saved. The action returns the preview
   together with the exact argument list it sent and, when the backend found the preview valid, a
   **preview token** issued by `lib/server/previews.ts`. The token is an HMAC made with the server's
   session secret over the operation, the SHA-256 of the argument list, a tag of the operator session,
   the operator, the store's revision, runtime mode and store kind at that moment, the issue and
   expiry times (10 minutes apart) and a random identifier. It holds no payload, no session identifier
   and no secret, and it authorises nothing by itself.
4. **Confirm.** The confirm form sends the arguments and the token back. They come from the browser,
   so they are not trusted: `confirmSnapshotAction` runs `authoriseRequest()` again, takes the operator
   ID from the session, never from the form, and then `verifyPreviewToken()` requires that this
   session previewed exactly these arguments for this operation. A missing token
   (`PREVIEW_REQUIRED`), one this server did not issue or that was edited (`PREVIEW_INVALID`), an
   expired one (`PREVIEW_EXPIRED`), one from another session (`PREVIEW_OTHER_SESSION`) and any
   difference in operation or arguments (`PREVIEW_MISMATCH`) are refused, and nothing is signed or
   sent to the backend. The remaining steps run in a queue, one change at a time: a token that was
   already used is refused (`PREVIEW_USED`); the store's current revision, mode and kind are read
   and must be the ones the preview was calculated against, otherwise a fresh preview is required
   (`PREVIEW_STALE`); then the token is marked used.
5. `lib/server/operations.ts` calls `signGrant("recordSnapshot", [payload], operatorId)`: an Ed25519
   signature over the operation name, the SHA-256 of the argument list, the operator, the audience,
   issue and expiry times (60 s apart) and a random identifier.
6. The generated client sends `FieldworkOperations.recordSnapshot(payload, grant)` to the Gateway,
   which invokes the method. The Gateway checks nothing.
7. In the backend, `mutate()` calls `auth.verifyGrant()` before anything else. It fails closed with
   `WRITES_DISABLED` when the instance is read-only, then checks signature, audience, lifetime,
   expiry, operation and argument hash.
8. `store.commit()` takes the writer lock, reloads the document, verifies the grant again against the
   grants already used (replay protection), and runs the same ingestion function the preview ran. If
   the result has any error, nothing is written and the grant is not consumed (`VALIDATION_FAILED`).
9. The store appends one audit event (sequence number, event type, operator from the grant, hash of
   the previous event), records the grant identifier, increments the revision, validates the whole
   document, and replaces the file atomically (temporary file, flush, copy of the previous revision
   to `.bak`, rename).
10. The method returns the saved result: counts, the event type (`CHANGE`, or `REPLAY` when an
    identical record was already stored and nothing changed), before and after figures per affected
    project, the audit event ID, who recorded it and the new revision. The action revalidates the
    layout and the page shows the saved panel.

Registration, corrections and CSV import follow the same two-step flow with their own preview
methods and the same binding: for an import the token covers the template and the exact file text.
The soft launch decision and the stage change have no preview method: each is one small record sent
directly (`DirectForm`), through `authoriseRequest()` and the grant path, steps 5 to 10. They need
no preview token, but they take their turn in the same queue of changes.

A caller that reaches the Gateway directly (another Graft client, an MCP client, an AI agent) can run
steps 6 to 7 but cannot produce step 5, so it is refused.

## Material decisions

| Decision | Choice | Why | Trade-off |
|---|---|---|---|
| Where the Graft client runs | Next.js **server** | Security boundary: the browser gets HTML only, no Gateway address, no credential path | Browser-direct Graft invocation was **not attempted**; it would need the Gateway reachable from the browser and CORS/HTTP2 settings |
| Result shape | JSON text envelope | The Gateway typed this JavaScript module's values as string/integer/number. One envelope gives the Graft client and MCP tools byte-identical results and explicit error codes | Not the typed-DTO style GraftCode recommends. Moving the producer to TypeScript DTOs is an open option |
| Backend language | Plain CommonJS JavaScript | Loaded directly by the Gateway, no build step, no dependencies to resolve in its runtime | No compile-time types in the backend; compensated by the unit suite and Zod at the boundary |
| Write methods in a separate class (Phase 1) | `FieldworkOperations`, apart from `FieldworkService` | The split between "never changes data" and "changes data, grant required" is visible in the contract, in the generated client and in the code. The web app imports the write class in one file only (`lib/server/operations.ts`) | The Gateway still publishes both classes to every caller. The split is clarity, not access control |
| Authorisation (Phase 1) | Signed, single-use grants verified inside the backend | The Gateway has no authentication and no per-caller identity that this project could rely on (`--useContext` is marked deprecated in 1.5.1). A grant bound to one operation and the hash of its arguments means a caller without the signing key can change nothing, whichever route it uses. The backend holds only the public key | One operator, one access code, no roles. Replay protection depends on the used-grant list saved with the store. The grant does not hide data: every read is open to anyone who can reach the Gateway |
| When changes are enabled (Phase 1) | Only when network isolation of `gg.exe` is verified, a verification key exists and `--read-only` was not given | Grants protect changes; they do not protect reads or the contract. The Gateway is therefore not allowed to accept changes while other machines can reach it | On a machine without the firewall rule every instance is read-only. On the development machine the rule exists since 3 December 2026; the demo instance is still read-only there, because operator access has not been set up and so no verification key exists |
| Previews (Phase 1) | Separate read-only methods on `FieldworkService` | A preview needs no grant, so validation and the recalculated impact can be shown before anything is authorised, and on a read-only instance. The preview and the commit run the same ingestion function, so they agree | Three more public methods. The soft launch decision and the stage change have no preview |
| Binding confirm to preview (Phase 1) | A signed, short-lived preview token checked by the web server before it signs a grant | The confirm request's arguments come back from the browser. Without the binding the server would sign whatever was submitted, so "saves exactly what was previewed" was a property of the page, not of the server. A token needs no server-side record and no change to the backend contract | The store binding is the revision, so any saved change between preview and confirm requires a fresh preview, even an unrelated one. The used-token register and the queue live in the web server process (see "Limits of this design") |
| Storage (Phase 1) | One schema-versioned JSON file per store, replaced atomically | A change, its audit event and the consumed grant are saved in one file replacement, so they cannot disagree after a crash. No database server to install or secure for synthetic data at this size. The previous revision is kept as `.bak` | Whole-file rewrite on every change; one writer at a time: concurrent writers are serialised by a lock file, and one that waits longer than 8 seconds is refused with `STORE_BUSY`. Not suitable for large volumes or heavy concurrent writing. Schema versions are never upgraded silently: an older file is refused with `DATA_SCHEMA_UNSUPPORTED` |
| Audit trail (Phase 1) | Hash-chained events inside the store; revision equals the number of events; every event is typed `CHANGE` or `REPLAY` | Edits, deletions and reordering made outside the application, and a revision that does not match the event count, are detected when the store is loaded | A local integrity check only. It is not externally anchored: someone with administrator or file access can rewrite the entire local store, trail and revision together, and nothing here would detect it. No external audit service is used in Phase 1 |
| Input strictness (Phase 1) | A field that is not part of a payload is refused (`UNKNOWN_FIELD`) with the accepted field it most likely stands for | A misspelt optional field would otherwise be dropped and its value silently become "not reported". A payload that claims `actor`, `role`, `approved` or `recordedBy` is refused field by field instead of being ignored | A caller that sends extra fields must remove them. Decided by the product owner on 3 December 2026 |
| Time zones (Phase 1) | Fixed list in `src/timezones.js` | The Gateway's embedded runtime cannot resolve IANA zones through `Intl` (only UTC works), while the Node.js that runs the tests can. Asking the runtime would make one registration valid in tests and invalid in the Gateway. The backend never converts times: it stores UTC, and the web app uses the zone name only for display | The list must be refreshed when the tz database adds or renames zones |
| Clock (Phase 1) | Decided by the runtime mode | Deterministic demo and tests; the operational mode uses the system clock. Replaces the Phase 0 `QUOTAPILOT_CLOCK` switch, which no longer does anything | The demo always shows 3 December 2026, 09:00 UTC |
| Caching | None | Freshness and truthful failure matter more than speed at this size | Every page view makes backend calls |
| MCP usage in the web app | Raw `fetch` probe | Only connectivity is needed now | An MCP SDK / Agents SDK client comes with the AI copilot phase |
| TypeScript 6.0, ESLint 9 | Not TS 7 / ESLint 10 | `eslint-config-next` and `typescript-eslint` peer ranges | Upgrade when the tooling supports it |
| Monorepo | npm workspaces | One install, one lockfile, shared scripts | None significant |

## Error model

Backend errors arrive as an envelope with `ok: false` and `error: { code, message, details? }`. A
grant and a file system path are never part of an error.

| Situation | Backend / transport | Web behaviour |
|---|---|---|
| Unknown or malformed project ID, unreadable payload, unknown import type | `NOT_FOUND` / `INVALID_INPUT` / `PAYLOAD_TOO_LARGE` | Not-found state for a project page; otherwise an error panel |
| Data store missing or invalid | `DATA_NOT_INITIALISED` / `DATA_UNREADABLE` / `DATA_INVALID` | Error panel with the backend's message |
| Store written by an older schema | `DATA_SCHEMA_UNSUPPORTED` | Error panel "The data store has an unsupported format" |
| Runtime mode or store misconfigured | `MODE_INVALID` / `STORE_NOT_CONFIGURED` / `STORE_NOT_PERMITTED` | Error panel |
| Change sent to a read-only instance, or no valid verification key | `WRITES_DISABLED` (even with a genuine grant) | "Changes are disabled on this service instance". The confirm button is disabled beforehand, with the reason |
| Change without a grant | `GRANT_REQUIRED` | "The change was not authorised" |
| Grant malformed, wrongly signed, wrong audience, lifetime over 120 s, issued in the future | `GRANT_INVALID` | "The change was not authorised" |
| Grant past its expiry | `GRANT_EXPIRED` | "The authorisation expired before the change was saved" |
| Grant issued for another operation or other data | `GRANT_MISMATCH` | "The change was not authorised" |
| Grant already used | `GRANT_REPLAYED` | "This change was already submitted" |
| Authorised change whose data fails validation, including a payload with a field it may not carry (`UNKNOWN_FIELD`) | `VALIDATION_FAILED` with `details.errors` (row, field, code, message). Nothing saved, grant not consumed | "Nothing was saved" with the list of problems |
| Another change is being saved, or the file cannot be written | `STORE_BUSY` / `STORE_UNAVAILABLE` / `STORE_WRITE_FAILED` / `CHANGE_REJECTED` | Error panel; nothing was changed |
| Preview of invalid data | Envelope `ok: true` with `valid: false` and the problems (for example field code `INVALID_TIMEZONE`) | Preview panel "this cannot be saved yet"; no confirm button |
| No operator session, or the session ended | Web server only: `AccessError` `SIGN_IN_REQUIRED` | Redirect to `/sign-in` for a page; "Sign in to continue" for a form |
| Cross-origin request, unknown host name, missing or wrong CSRF token | Web server only: `AccessError` `REQUEST_REJECTED`. Nothing reaches the backend | "The request was refused" |
| Operator access not set up | Web server only: `AccessError` `NOT_CONFIGURED` | "Operator access is not set up" |
| A confirmation without a preview, with a token this server did not issue, or with an expired one | Web server only: `AccessError` `PREVIEW_REQUIRED` / `PREVIEW_INVALID` / `PREVIEW_EXPIRED`. Nothing is signed or sent to the backend | "Preview the change before saving" and similar; the operator previews again |
| A confirmation whose operation or arguments differ from the preview, or whose preview belongs to another session | Web server only: `AccessError` `PREVIEW_MISMATCH` / `PREVIEW_OTHER_SESSION`. Nothing is signed or sent | "Nothing was saved: this is not what was previewed" |
| A preview that was already confirmed, or whose data changed since | Web server only: `AccessError` `PREVIEW_USED` / `PREVIEW_STALE`. Nothing is signed or sent | "This preview was already confirmed" / "The data changed: preview again" |
| Gateway not running | Client connection refused (fails in milliseconds) | "Fieldwork backend is not reachable" panel; indicator "Gateway unreachable"; `/api/health` 503 |
| Response does not match the schema | Zod failure → `ContractError` | Error panel "unexpected response" |
| Unexpected backend exception | `INTERNAL_ERROR` with a generic message | Error panel |

A project page streams (it has a loading boundary), so a not-found result is delivered with HTTP 200
and a `noindex` tag rather than a 404 status. This is Next.js behaviour and acceptable for an internal tool.

## Security boundaries

**Secrets and where they live**

- `.env` (git-ignored) holds the GraftCode project key. `scripts/lib/env.mjs` reads the file itself;
  values are never exported to the shell, printed, or passed as arguments. The Gateway child process
  receives `GC_PROJECT_KEY`; `OPENAI_API_KEY` is removed from its environment.
- `.quotapilot/` (git-ignored, created by `npm run operator:set-code` or `npm run operator:init`)
  holds the operator record with a salted scrypt hash of the access code, the session secret and the
  Ed25519 key pair. The web server reads the private material; it never reaches the browser or the
  Gateway. The Gateway receives the **public** key only, through its process environment.
- `npm run operator:set-code` is the recommended way to set up operator access. The operator types
  the access code twice at a hidden prompt. It must have at least 12 characters and six different
  ones; letter case and surrounding spaces do not count. It is stored only as a salted scrypt hash,
  is never displayed or written in clear, and is never accepted as a command-line argument or an
  environment variable. The command needs a real terminal and changes nothing without one. It does
  not rotate keys. `npm run operator:init` generates a code instead and writes it once to
  `.quotapilot/operator-access-code.txt` for the operator to read and delete; the automated tests
  use that form for their disposable credentials, in their own temporary folder.
- Next.js loads env files only from `web/`, which contains none. The web server is told only where
  the security folder is.
- Gateway output is masked (project key, token part, anything JWT-shaped, anything grant-shaped)
  before it is written to the log.

**The Gateway**

- It listens on all interfaces (1.5.1 has no listen-address option) and authenticates nobody. Every
  public method of both classes is reachable through the Graft and through MCP by anything that can
  connect. Whether other machines can connect depends on the host firewall.
- Reads and previews are therefore open to every caller that can reach it. This is accepted only for
  synthetic data.
- Changes are refused unless they carry a valid grant, and the launcher enables changes only when
  inbound access to this project's `gg.exe` is verifiably blocked on every Windows Firewall profile.
  `QUOTAPILOT_WRITES` and `QUOTAPILOT_GRANT_PUBLIC_KEY` inherited from the shell are discarded; only
  the launcher's decision sets them.
- **Current state of the development machine (3 December 2026):** the product owner created the
  block rule `QuotaPilot-Gateway-Block-Inbound`, and the check verifies it in the effective firewall
  policy. The isolated test instance therefore runs with changes enabled in the write phases of the
  test runner, and the write path has been exercised against a real Gateway. The demo instance
  reports changes enabled as well, since the product owner set up operator access the same day; no
  change has been saved in the demo workspace yet. Isolation is verified as configuration only; no
  connection test from a second device has been performed. See "Network exposure of the Gateway" in
  [GRAFTCODE_INTEGRATION.md](GRAFTCODE_INTEGRATION.md).

**The authorisation boundary (grants)**

- A grant names one operation, the SHA-256 of its exact arguments, the operator, the audience, and
  an issue and expiry time at most 120 s apart. It is accepted once. The identifier of a used grant
  is saved in the same file replacement as the change, so replay protection survives a restart.
- The operator named in the audit trail comes from the verified grant only. A payload that claims
  its own actor, role or approval gains nothing: on an authorised change those are unknown fields
  and the change is refused (`UNKNOWN_FIELD`); without a valid grant the change is refused before
  the payload is read.
- An AI agent or any other MCP or Graft caller cannot create a grant: it would need the private key,
  which only the web server reads.

**The web boundary**

- The dashboard is bound to `127.0.0.1` and serves plain HTTP there (`npm run dev` and
  `npm run start -w web` both pass `-H 127.0.0.1`). The end-to-end tests check the binding of the
  two test web servers on ports 3100 and 3101: a connection to `127.0.0.1` succeeds and a connection
  to each of the machine's own non-loopback IPv4 addresses is refused. That tests the binding, not a
  firewall.
- Sign-in uses one access code, stored only as a salted scrypt hash. Five wrong attempts within five
  minutes lock sign-in for 60 seconds, across the whole server.
- The session cookie (`qp_session`) is HttpOnly, SameSite=Strict and HMAC-signed, valid for 8 hours
  and only for the operator record that issued it.
- Every Server Action that changes state checks same-origin (allowed host names: `localhost`,
  `127.0.0.1`, `[::1]`, plus `QUOTAPILOT_ALLOWED_HOSTS`), the session, and a CSRF token bound to the
  session.
- **A confirmation saves exactly what was previewed.** The arguments of a confirm request are
  browser-controlled, so the server signs a grant for them only when they carry the preview token it
  issued for a valid preview of exactly those arguments, in this operator session, for this
  operation, against the store as it still is, within 10 minutes, and not used before
  (`lib/server/previews.ts`). This applies to registration, snapshots, corrections and CSV imports.
  Changing a hidden field of the confirm form therefore saves nothing. The token is made with the
  session secret, which never leaves the server; the grant signing key is a different key and is
  used only after the token has been verified. The backend's own validation, the grant checks and
  the business idempotence are unchanged and still apply to what is finally sent.
- Read pages need no sign-in.

**Limits of this design**

- One operator and one access code: no user accounts, roles or per-project permissions.
- The preview binding's used-token register and its one-at-a-time queue are in the memory of the one
  web server process, which is the only holder of the grant signing key. After a restart of the web
  server a used token is no longer remembered; it is then refused because the change it saved moved
  the store's revision. With more than one web server process, a change made through another
  process could land between the freshness check and the save; the backend would still validate it
  and the grant protections would still hold. The binding is to the store's revision, mode and kind:
  restoring a store to an earlier state (a demo reset returns the revision to 0) makes an
  outstanding token for that revision look fresh again until it expires.
- No TLS: the dashboard serves plain HTTP on `127.0.0.1`, and Graft and MCP traffic to the Gateway
  is unencrypted. Acceptable only while every caller is on this machine.
- The firewall check verifies the effective configuration on this machine. A connection test from a
  second device has not been performed, so isolation from the local network is verified as
  configuration only. A connection from this machine to its own network address proves nothing
  about the firewall.
- The audit trail is a hash chain inside the local store file. It detects edits, deletions and
  reordering made outside the application, and a revision that does not match the number of events.
  It is not externally anchored and gives no guarantee against someone with administrator or file
  access rewriting the entire local store, trail and revision together. No external audit service
  is used in Phase 1.

## Phase 3: the AI copilot and recovery actions

Detailed in [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md). In terms of the boundaries above:

- **A second, read-only path into the backend.** The web server runs one agent with the OpenAI
  Agents SDK (`web/lib/copilot/`). It reaches the backend through the Gateway's native MCP endpoint,
  not through the generated client, and only through an invocation guard. It is offered ten
  read-only tools of the 32 the Gateway publishes. The page-rendering path (generated Graft client)
  is unchanged. No REST endpoint was added; the copilot's own entry points are Server Actions.
- **The model is outside the trust boundary.** It holds no credential and has no tool that changes
  anything. What it returns is checked against the evidence of its own tool calls before it is
  shown. The same checks run on the deterministic mock that replaces the model by default.
- **The change path gained one operation family, not a new mechanism.** Recording an internal
  recovery action uses the Phase 1 mechanism (operator session, same-origin and CSRF checks, review
  then confirm, a single-use Ed25519 grant bound to the exact arguments) plus an approval that the
  backend checks **under its writer lock**: exact proposal, operator, store generation, revision,
  expiry, not used before. This closes, for this operation, the four limits recorded for the Phase 1
  preview binding (web-side revision check, arrival-time expiry, in-process replay register,
  revision-only store binding). The Phase 1 operations keep their Phase 1 binding.
- **The store gained an identity.** `storeGeneration` (see [DATA_MODEL.md](DATA_MODEL.md)) is
  reported in every response's `meta`.
- **Web server state.** Investigations are held in the web server's memory (bounded, not persisted);
  recorded actions are in the fieldwork store.

## The three paths, in one view (Phase 4 summary for reviewers)

```
Application reads and previews:
  Browser → Next.js server (127.0.0.1) → generated Graft client (ws://127.0.0.1:80/ws) → GraftCode Gateway → FieldworkService

AI investigations (read-only):
  Browser → Next.js server → OpenAI Agents SDK runner (mock model by default) → invocation guard (10 of 32 tools)
          → native GraftCode MCP (http://127.0.0.1:81/mcp) → FieldworkService → deterministic analytics and recovery engine

Approved changes:
  Operator confirmation (session, same origin, CSRF, review token) → Next.js server → Ed25519 grant (+ approval for recovery actions)
          → generated Graft client → FieldworkOperations → backend validation under the writer lock → record + audit event, one atomic save
```

GraftCode is central because both client surfaces come from the same two backend classes: the
dashboard uses the generated typed client, the AI uses the native MCP tools, and no REST business
endpoint exists between them (`/api/health` is a connectivity probe). Numbers are calculated only in
the backend; the AI reads them and the simulator's results and is validated against them; it holds no
credential and has no tool that changes data; changes go through the operator path only. Phase 4
added no component: see [HACKATHON_READINESS.md](HACKATHON_READINESS.md).

## Not built yet

A database, user accounts and roles, authentication or TLS on the Gateway itself, connectors to
survey or sample platforms (data enters by form or CSV only), real (non-synthetic) data, an
externally anchored audit log, executing any recovery action outside this product (Phase 3 records
an operator-approved INTERNAL follow-up only: it sends nothing and changes no fieldwork figure; see
[PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md)), a live model run (the OpenAI path exists, but
`AI_MODE=mock` is the default; two authorised live evaluations were rejected by validation, so live
behaviour is not validated), recording an external decision
against an action, deployment. See
[DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md).
