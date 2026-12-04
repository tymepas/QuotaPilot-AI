# GraftCode integration

This records what was **actually observed** on this machine with GraftCode Gateway 1.5.1, not what the
documentation suggests. Anything not verified here is marked as such. It covers Phase 1 (checked
3 December 2026): two hosted classes, a guarded write surface, runtime modes and a second Gateway
instance for tests.

## Summary

| Item | Value |
|---|---|
| Gateway | **1.5.1**, native Windows `gg.exe` (x64), local. Banner: `Gateway 1.5.1 / Your code. Every language.` |
| Embedded runtime | Node.js 22.18 (`HypertubeNodejs2218RuntimeNative.dll`), unpacked to `.graftcode/1.5.1/` on first run |
| Hosted module | `services/fieldwork/package.json` (`quotapilot-fieldwork` 0.4.0, CommonJS, `main: index.js`), exporting two classes: `FieldworkService` and `FieldworkOperations` |
| Start command (demo instance) | `gg.exe .\services\fieldwork\package.json --port 80 --httpPort 81 --gatewayName quotapilot-ai` |
| Start command (test instance) | `gg.exe .\services\fieldwork\package.json --port 8090 --httpPort 8091 --gatewayName quotapilot-ai-test` |
| Project key | `GC_PROJECT_KEY` in the Gateway process environment only (not on the command line) |
| Generated client | `@graft/npm-quotapilot-fieldwork@0.4.0`, from the project's `grft.dev` registry |
| Graft transport | WebSocket `ws://127.0.0.1:80/ws` (test instance: `ws://127.0.0.1:8090/ws`) |
| MCP endpoint | `http://127.0.0.1:81/mcp` (test instance: `http://127.0.0.1:8091/mcp`). Streamable HTTP, protocol `2025-06-18`, server `graftcode-gateway` 0.1.0 |
| MCP tools | **19**, named exactly as the methods: 11 read, 3 preview, 5 write |
| Other HTTP routes | `/status` (200 `OK`), `/GV` (Vision UI), `/npm` (install command), `/libraries` (contract JSON). `/npm` and `/libraries` also answer on port 80 |
| Listening address | **All network interfaces.** 1.5.1 has no listen-address option |
| Authentication | **None**, on the Graft WebSocket or on MCP |
| Changes on this machine | The network gate is **open** since 3 December 2026: the firewall block rule exists and is verified in the effective policy (see "Network exposure of the Gateway"). The test instance runs with changes enabled in the write phases of the test runner. The demo instance also reports **changes enabled** since the product owner set up operator access on 3 December 2026; no change has been saved in the demo workspace yet (revision 0) |

The `127.0.0.1` addresses above are how local callers reach the Gateway. They do not describe what it
is bound to.

Gateway 1.5.2 exists upstream. 1.5.1 was used because the binary was already on this machine and
nothing needed to be downloaded. Upgrading is untested.

## Running the Gateway

`scripts/gateway.mjs` wraps the binary:

| Command | Behaviour |
|---|---|
| `npm run gateway:start` | Checks the instance's ports are free (launcher exit 2 if not), starts the Gateway detached, waits up to 120 s until `/status` answers and MCP `initialize` succeeds, records pid, start time, runtime mode and the write decision in the pid file. Prints the runtime mode and `changes: ENABLED` or `DISABLED (read-only)` with the reason |
| `npm run gateway:status` | JSON status including `mode`, `changesEnabled` and `changesNote`; exit 1 unless the process, `/status` and MCP are all healthy |
| `npm run gateway:stop` | Stops the process **only if** its pid, executable path and start time match the recorded ones (exit 3 otherwise). It never kills by name or port |
| `npm run gateway:run` | Foreground run (Ctrl+C stops it). Use it to see why a start was refused |

Options, after `--` when used through npm:

| Option | Effect |
|---|---|
| `--instance demo` (default) | The workspace instance: ports 80 / 81, name `quotapilot-ai`, `logs/gateway.pid.json`, `logs/gateway.log`. Runtime mode `demo` or `operational` |
| `--instance test` | The isolated instance for automated tests: ports 8090 / 8091, name `quotapilot-ai-test`, `logs/gateway.test.pid.json`, `logs/gateway.test.log`. Always runtime mode `test`. Refuses to start (launcher exit 4) unless `QUOTAPILOT_DATA_FILE` names a store in a folder that carries the `.quotapilot-test-store` marker. Started and stopped by `scripts/run-tests.mjs`, not by hand |
| `--read-only` | Never enable changes on this instance, whatever the firewall state |

Secret handling: the script reads `.env` itself, puts `GC_PROJECT_KEY` in the child environment,
removes `OPENAI_API_KEY` from it, and masks the key, its token part, anything JWT-shaped and anything
shaped like an operator grant before writing Gateway output to the log. Startup takes about 4 to 5
seconds (`[5/5] Completed in 4.3s … Your module is ready to connect`).

Ports and name can be changed with `QUOTAPILOT_GATEWAY_WS_PORT`, `QUOTAPILOT_GATEWAY_HTTP_PORT` and
`QUOTAPILOT_GATEWAY_NAME` (test instance: `QUOTAPILOT_TEST_GATEWAY_WS_PORT`,
`QUOTAPILOT_TEST_GATEWAY_HTTP_PORT`). The web server then needs `QUOTAPILOT_GRAFT_HOST` /
`QUOTAPILOT_MCP_URL` to match; `npm run dev` sets them itself.

### Runtime modes

The launcher always passes `QUOTAPILOT_MODE` to the backend explicitly. For the demo instance it is
read from `QUOTAPILOT_MODE` (`demo` or `operational`, default `demo`); anything else is refused
(launcher exit 4). Test mode is selected only by `--instance test`.

| Mode | Store | Clock for calculations |
|---|---|---|
| `demo` | The synthetic demo workspace, `services/fieldwork/data/fieldwork.json`, falling back to the committed seed until the first write | Fixed: the dataset's reference time, 2026-12-03T09:00Z |
| `test` | The temporary file named by `QUOTAPILOT_DATA_FILE`, in a marked folder | Injected with `QUOTAPILOT_TEST_NOW` |
| `operational` | `services/fieldwork/data/operational/fieldwork.json`, starting empty | The system clock |

Before spawning `gg.exe` the launcher removes `QUOTAPILOT_MODE`, `QUOTAPILOT_DATA_FILE`,
`QUOTAPILOT_TEST_NOW`, `QUOTAPILOT_CLOCK`, `QUOTAPILOT_WRITES` and `QUOTAPILOT_GRANT_PUBLIC_KEY` from
the inherited environment and sets only the values it decided. Nothing left in a shell can switch the
write surface on, change the clock or redirect the store. (`QUOTAPILOT_CLOCK` was the Phase 0 switch;
it no longer does anything.)

`getServiceHealth` reports the dataset ID, store kind, mode, clock and whether changes are enabled,
without any file system path.

### The write gate

Changes are enabled on an instance only when **all** of these hold. The decision is made in
`decideWrites()` in `scripts/gateway.mjs` and fails closed.

1. `checkIsolation()` in `scripts/lib/network.mjs` verifies, in the effective firewall policy, that
   inbound access to this project's `gg.exe` is blocked on every Windows Firewall profile (details
   below).
2. A grant verification key exists in the security folder. Setting up operator access creates it:
   `npm run operator:set-code` (recommended) or `npm run operator:init`.
3. `--read-only` was not given, and `QUOTAPILOT_WRITES` is not set to `disabled`.

When they hold, the launcher sets `QUOTAPILOT_WRITES=enabled` and `QUOTAPILOT_GRANT_PUBLIC_KEY` (the
public key only, base64) in the Gateway's environment. Otherwise the backend runs read-only and
answers `WRITES_DISABLED` to every change, even one that carries a genuine grant. There is no setting
that forces changes on.

The reason is printed after `changes: DISABLED (read-only) -` and recorded in the pid file. It is one of:

| Reason printed | Condition that failed |
|---|---|
| `read-only was requested` | `--read-only`, or `QUOTAPILOT_WRITES=disabled` |
| `network isolation is not verified (...) Run "npm run network:check" for the remediation.` | Condition 1. The brackets hold what the check found |
| `no grant verification key was found. Set up operator access first: "npm run operator:set-code".` | Condition 2 |

When all three hold it prints `changes: ENABLED - network isolation verified and a grant verification
key is present`.

### Setting up operator access

`npm run operator:set-code` (the same as `node scripts/operator-init.mjs --prompt`) is the recommended
command. It creates whatever security material is missing and lets the operator choose the access code:

- the code is typed twice at a hidden prompt, and is never displayed;
- it must have at least 12 characters and at least six different ones. Letter case and surrounding
  spaces do not count;
- it is stored only as a salted scrypt hash. It is never written in clear, and never accepted as a
  command-line argument or an environment variable;
- it needs a real terminal. Without one it refuses to run (exit 3) and changes nothing;
- it removes a clear-text code file left by an earlier generated code;
- it does not rotate the keys or the session secret.

`npm run operator:init` still exists. It generates a code and writes it once to
`.quotapilot/operator-access-code.txt`, for the operator to read and then delete. The automated tests
use that form for their disposable credentials, in their own temporary folder.

Restart the Gateway and the dashboard after either command, so that the backend receives the
verification key.

### State of the operator actions on this machine (3 December 2026)

None of these is done by the project scripts on their own.

| Action | State | Command |
|---|---|---|
| Create the firewall block rule | **Done** by the product owner on 3 December 2026, and verified in the effective policy | See "Network exposure of the Gateway" |
| Reset the demo workspace | **Done** on 3 December 2026 with the product owner's authorisation. The Phase 0 file (schema version 1) was backed up beside the store and replaced by the schema version 2 seed | `npm run demo:reset -- --confirm` |
| Set up operator access | **Done** by the product owner on 3 December 2026 with the hidden prompt. Checked by file name only: the operator record, session secret and key pair exist and there is no clear-text access code file. The project never reads the access code. The demo Gateway then reported `changesEnabled: true` | `npm run operator:set-code`, then restart the Gateway and the dashboard |
| Probe from a second device | **Not done.** Isolation is verified as configuration only | See "Limitation: no independent probe yet" |

## How the Gateway maps the JavaScript classes

Observed from the generated package and MCP `tools/list`:

- Each public static method of **each exported class** becomes one Graft method (on a generated class
  of the same name) and one MCP tool. Module-level helper functions that are not exported are not
  published.
- An MCP tool is named exactly as the method, with no class prefix. `tools/list` returns exactly 19
  tools. What the Gateway does when two classes have a method of the same name was not tested; the
  names are kept unique.
- JavaScript values are typed `string | integer | number`. Every argument is required.
- A tool's MCP description is **only the first sentence** of the method's JSDoc. Nothing after the
  first full stop reaches an MCP client.
- `@param` text becomes the description of that input-schema property.
- `@returns` text becomes the output-schema description.

Because of the first-sentence rule, the project writes what a caller must know into that sentence:

| Group | First sentence ends with | Example |
|---|---|---|
| Read (11) | `(read-only).` | `getProjectPerformance` |
| Preview (3) | `(read-only preview).` | `previewSnapshot` |
| Write (5) | States that it changes data, "requires a signed operator grant from the QuotaPilot web server and is refused without one." | `recordSnapshot` |

The `grant` parameter's description ends "An AI agent cannot create one." The integration tests assert
these texts against the real `tools/list`.

Parameter shapes of the write tools (business arguments first, then `grant`, all required strings):

| Tool | Parameters |
|---|---|
| `registerProject` | `payloadJson`, `grant` |
| `recordSnapshot` | `payloadJson`, `grant` |
| `importCsv` | `kind`, `csvText`, `grant` |
| `recordSoftLaunchReview` | `payloadJson`, `grant` |
| `updateFieldworkStage` | `payloadJson`, `grant` |

Structured input crosses the Gateway as JSON text in one string argument (`payloadJson`, at most
256 KB); a CSV file crosses as its text (`csvText`, at most 256 KB and 2,000 rows). The grant is bound
to the SHA-256 of the business arguments in order, so it cannot be reused for other data.

Because structured types are not carried for an untyped JavaScript module, every method returns **JSON
text** in one envelope (`{ ok, data, meta }` or `{ ok:false, error, meta }`). GraftCode's own guidance
prefers typed DTOs and plain arrays; a TypeScript producer with DTO classes is an open design option
(see `docs/vendor/graftcode-rules/README.md`).

### Embedded runtime: `Intl` cannot resolve IANA time zones

The Gateway's embedded Node.js 22 runtime cannot resolve IANA time zone names through `Intl`. Only
`UTC` works there. The Node.js that runs the unit tests resolves them normally. A check written with
`Intl` therefore accepts `America/Toronto` in a unit test and rejects it inside the Gateway.

The backend does not ask the runtime. It validates a project's zone against the fixed list in
`services/fieldwork/src/timezones.js` and never converts times with it: all times are stored in UTC,
and the web app (ordinary Node.js) uses the name only to display a time in the project's zone. The
read-only integration phase previews a registration in the real Gateway for `America/Toronto`,
`Asia/Kolkata`, `Europe/London`, `Australia/Sydney` and `UTC`.

## Generated Graft client

Install command, copied from the Gateway log (also served at `http://127.0.0.1:81/npm`):

```
npm install --registry https://grft.dev/<registry-id>__graftcode @graft/npm-quotapilot-fieldwork@0.4.0
```

`npm run graft:sync` reads that line from `logs/gateway.log`, writes the scoped registry entry
`@graft:registry=https://grft.dev/<registry-id>__graftcode/` to `.npmrc` (refusing if the file contains
credentials), and installs the exact version into the `web` workspace. Run it after
`npm run gateway:start`, so the log belongs to the current backend code. With `-- --instance test` it
reads `logs/gateway.test.log` instead. With a real project key the registry ID stayed the same across
Gateway restarts.

About the package: ESM with a CommonJS build, depends on `hypertube-nodejs-sdk` 3.2.1 (public npm),
exports `GraftConfig`, `FieldworkService` and `FieldworkOperations`. The static methods of both classes
return `Promise<string>`.

**Version 0.4.0 (Phase 3, 4 December 2026).** Five methods were added, so the minor version was
raised: `previewRecoveryAction`, `listRecoveryActions` and `getRecoveryAction` on `FieldworkService`;
`recordRecoveryAction(proposalJson, approvalJson, grant)` and `updateRecoveryActionStatus(payloadJson,
grant)` on `FieldworkOperations`. Every response's `meta` gained `storeGeneration`, and the service
health's dataset gained `storeGeneration` and `recoveryActionCount`. No existing signature changed.
The demo Gateway was stopped and started (its workspace was not reset and holds no saved change) and
`npm run graft:sync` installed `@graft/npm-quotapilot-fieldwork@0.4.0`. `tools/list` returns **32**
tools: 21 read, 4 preview, 7 mutation. The AI copilot is offered ten of the read tools and nothing
else; the allowlist, the three enforcement layers and the copilot's use of this endpoint through the
OpenAI Agents SDK's MCP client are in [PHASE3_AI_COPILOT.md](PHASE3_AI_COPILOT.md). The two new
mutations state in their first sentence that they need a signed operator grant, like the other five.

**Version 0.3.2 (Phase 2 targeted review, 4 December 2026).** No signature changed. The simulation
result gained `outcome.conditions`, new issue codes (`COMMITMENT_OVERDUE`, `DELIVERY_DATE_IN_PAST`,
`NO_TIME_BEFORE_DEADLINE`, `QUOTA_CAPACITY_OVERLAP`) and the vendor view an `OVERDUE` commitment timing,
so the version was raised, the demo Gateway restarted (its workspace was not reset) and
`npm run graft:sync` installed `@graft/npm-quotapilot-fieldwork@0.3.2`. `tools/list` still returns 27 tools.

**Version 0.3.1 (Phase 2 acceptance corrections, 3 December 2026).** No signature changed. The
simulation's published return description gained `FEASIBLE_PENDING_BUDGET`, and commitments gained
the optional `capacityBasis` (with the CSV column `capacity_basis`), so the version was raised, the
Gateway restarted and `npm run graft:sync` installed `@graft/npm-quotapilot-fieldwork@0.3.1`. Do not
edit `services/fieldwork/package.json` with PowerShell 5.1 `Set-Content -Encoding utf8`: it adds a
byte-order mark and the Gateway then refuses to load the module (observed and corrected).

**Version 0.3.0 (Phase 2, 3 December 2026).** Eight read-only analytical methods were added to
`FieldworkService` (see [PHASE2_ANALYTICS.md](PHASE2_ANALYTICS.md)); no existing signature changed,
and `getServiceHealth` now also lists `methods.analysis` and `analyticsVersion`. The backend package
was raised to 0.3.0, the demo Gateway restarted (its log printed the 0.3.0 install command) and
`npm run graft:sync` installed `@graft/npm-quotapilot-fieldwork@0.3.0` into the web workspace and
`package-lock.json`. The generated `.d.ts` contains all 22 `FieldworkService` and 5
`FieldworkOperations` methods; `tools/list` on the live Gateway returns 27 tools with the JSDoc first
sentences as descriptions. The integration tests check, for every project, that each analytical
method returns the same result through the generated client, through MCP and from the in-process
engine.

**Version 0.2.1 and sync state on this machine (3 December 2026, Phase 1).** The backend package and the
generated client moved from 0.2.0 to 0.2.1. No method signature changed. The version was raised
because what the Gateway publishes had changed since 0.2.0 was generated: the first sentences of the
five write methods and the parameter and return descriptions were reworded, and the behaviour behind
the unchanged signatures changed (unknown fields are refused, audit events have a type, and the
snapshot history reports in-progress respondents as exact or as an upper bound). The root package
and the `web` package stay at 0.2.0.

After `npm run gateway:start` and `npm run graft:sync`, the three views of all 19 methods were
compared: the first JSDoc sentence in the backend against the live MCP tool description, the
backend's `@param` text against the MCP schema description, and both against the comments in the
generated client's `.d.ts` files. 19 of 19 agree. The installed client is 0.2.1 and is in step with
the backend. A fresh `npm run graft:sync` needs the demo Gateway started first.

Configuration (`web/lib/server/fieldwork.ts`), set once before the first call:

```ts
GraftConfig.host = host;        // QUOTAPILOT_GRAFT_HOST, default "ws://127.0.0.1:80/ws"
GraftConfig.stateless = true;
```

A host that is not `ws://` or `wss://` is refused, so the client can never fall back to in-memory
execution. Read and preview calls go through `web/lib/server/fieldwork.ts`; the five write calls go
through `web/lib/server/operations.ts`, which signs a grant for each call
(`web/lib/server/grants.ts`). Nothing else in `web/` imports the generated package.

`web/next.config.ts` lists the package and `hypertube-nodejs-sdk` in `serverExternalPackages` so
Next.js loads them from `node_modules` instead of bundling them.

### Proof that calls run remotely, not in memory

- `GraftConfig.host` defaults to `"inmemory"`. With that default the call **fails** with
  `Type FieldworkService not found`; there is no silent in-process fallback.
- `getServiceHealth` returns the pid and Node version of the process that executed it. Through the
  Graft it reports the **Gateway's pid** (equal to the instance's pid file; the integration tests
  compare it with `logs/gateway.test.pid.json`) and **Node v22.18.0**, while the caller runs Node v24.
  The integration tests assert that the pid is the Gateway's and that the remote Node is v22.
- With the Gateway stopped, the client fails within milliseconds (`ECONNREFUSED`); the web app shows its
  error state. When the Gateway comes back the client reconnects without restarting the web server.
- The client prints `[GraftConfig] …` lines when it initialises. They contain no secrets.

## Native MCP

Verified with raw HTTP requests (`tests/support/mcp-client.ts`), no SDK and no model:

1. `initialize` → protocol `2025-06-18`, `serverInfo { name: "graftcode-gateway", version: "0.1.0" }`,
   capabilities `{ tools: { listChanged: true } }`, and an `Mcp-Session-Id` response header.
2. `notifications/initialized` → HTTP 202.
3. `tools/list` → 32 tools since 0.4.0 (27 since 0.3.0, 19 in Phase 1), each with the description and input schema derived from the JSDoc.
4. `tools/call` → `content[0].text` holds a **JSON-encoded string of the method's JSON text**, so it is
   decoded twice.
5. A backend error (unknown project, refused change) comes back as a normal tool result whose envelope
   has `ok: false`.

| Group | Tools | What any MCP caller gets |
|---|---|---|
| Read | `getServiceHealth`, `getPortfolioOverview`, `listProjects`, `getProjectDetails`, `getProjectSnapshots`, `getProjectPerformance`, `getProjectVendors`, `getAuditTrail`, `getRegistrationOptions`, `listImportTemplates`, `getImportTemplate` | The data. No sign-in, no grant |
| Preview | `previewProjectRegistration`, `previewSnapshot`, `previewCsvImport` | Validation and the recalculated impact. Nothing is saved. No grant |
| Write | `registerProject`, `recordSnapshot`, `importCsv`, `recordSoftLaunchReview`, `updateFieldworkStage` | A refusal, unless the call carries a valid grant |

What a write tool answers:

| Instance | Call | Result | Verified against a real Gateway |
|---|---|---|---|
| Read-only (started with `--read-only`, or with the write gate closed) | Any: empty grant, invented text, a caller's own "approved", or a genuinely signed grant | `WRITES_DISABLED`; the store is unchanged; the refusal does not echo the grant | **Yes**, through the generated client and through MCP, for all five tools |
| Write-enabled | Empty grant | `GRANT_REQUIRED` | **Yes**, both paths, all five tools |
| Write-enabled | Invented text or a caller's own "approved" | `GRANT_INVALID`; the refusal does not echo the grant | **Yes**, both paths, all five tools |
| Write-enabled | Signed with another key, wrong audience, over-long lifetime, dated in the future | `GRANT_INVALID` | **Yes**, through the generated client |
| Write-enabled | Expired / issued for another operation or other data | `GRANT_EXPIRED` / `GRANT_MISMATCH` | **Yes**, through the generated client |
| Write-enabled | A grant that was already used | `GRANT_REPLAYED` | **Yes**, both paths, and again after a Gateway restart |
| Write-enabled | Valid grant, invalid data | `VALIDATION_FAILED`; nothing saved; grant not consumed | **Yes**, through the generated client |
| Write-enabled | Valid grant, a payload with a field it may not carry | `VALIDATION_FAILED` listing `UNKNOWN_FIELD`; nothing saved | **Yes**, both paths |
| Write-enabled | Valid grant, valid data | Saved as a `CHANGE`, with the audit event ID | **Yes**, both paths |
| Write-enabled | Valid grant, a record or a file that is already stored | Saved as a `REPLAY` event with `changesNothing: true`; no business record is created | **Yes**, both paths |

The write-enabled rows were observed through the real test Gateway on 3 December 2026, by
`tests/integration/writes/` and `tests/integration/persistence/`, after the network gate opened.
Before that, every instance on this machine was read-only and only the first row could be observed.
Results are in [TESTING_STRATEGY.md](TESTING_STRATEGY.md).

An AI agent connected to the MCP endpoint, or any other Graft or MCP caller, cannot create a grant.
A grant is an Ed25519 signature made with a private key that only the web server reads; the backend
holds the public key. An MCP client can deliver a grant that the web server issued, but only for the
exact operation and arguments it was issued for, once, within its lifetime (60 s as issued, 120 s at
most).

For the portfolio, the project list and all eight seeded projects (performance, details, snapshots,
vendors), the integration tests assert that the Graft result, the MCP result and a direct run of the
calculation engine are identical. The discovery and call traces are captured from real responses in
`logs/evidence/integration-evidence.json` (git-ignored); nothing is hand-written.

## Not verified / not attempted

- **A connection attempt from a second device** to confirm the firewall isolation. Not performed.
- **The write tools on the demo instance.** They were verified on the isolated test instance only.
  The demo instance reports changes enabled, but no change has been saved there yet (the demo
  workspace is at revision 0), and the automated tests never write to it.
- Calling the Graft directly from the browser (needs the Gateway reachable from the browser; GraftCode
  recommends HTTP/2 for header-carrying browser calls). The server-side client was chosen deliberately.
- `--graftOnly` (generate the client without hosting; the flag exists in 1.5.1), HTTP/2 and TCP servers,
  request headers and caller identity (`--useContext` is marked deprecated in 1.5.1), `--methods` / `--types`.
- Any authentication on the Graft WebSocket or the MCP endpoint. None is configured and none was observed.
- Two exported classes with a method of the same name.
- Gateway 1.5.2, Linux/macOS/Docker hosting.
- Behaviour without a project key (GraftCode's rules say the registry ID then changes on every start).
- An MCP client driven by an AI model. No model call was made in Phase 0 or Phase 1.
- **Gateway startup without internet access** (checked 4 December 2026, Phase 4). At start the
  Gateway logs "[5/5] Sending your module definition", and while an isolated read-only test instance
  started, `gg.exe` opened HTTPS connections to `grft.dev` (150.171.109.131) and to 20.215.168.230.
  It ignored `HTTPS_PROXY`/`HTTP_PROXY` set in its environment, so an offline start could not be
  simulated without changing system network settings, which was not done. While running, the demo
  Gateway held only loopback connections. Practical rule: start it while online and do not restart it
  where the network is unreliable. See [HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 4.

## The registry identifier (checked 3 December 2026)

`.npmrc` holds one line, `@graft:registry=https://grft.dev/<registry-id>__graftcode/`. The same
identifier appears once in `package-lock.json`, in the resolved URL of the generated package (together
with a second GUID for the package feed). Nothing else in the repository contains it.

**Credentials: none.** `.npmrc` has no `_auth`, `_authToken`, `_password`, username, or
`//host/:` entry. In `package-lock.json`, 528 of 529 resolved packages come from `registry.npmjs.org`
and one from `grft.dev`; no URL carries user information or a query string, all are HTTPS, and the
file contains no token-shaped text. The installed generated package contained no secret value when it
was checked in Phase 0 (version 0.1.0, 14 files). Version 0.2.1 has 16 files (the two extra are the
generated `FieldworkOperations` class); that check was not repeated for it.

**What the identifier is.** A GUID that identifies this GraftCode project. It is not the project
key: it does not appear in the key text, but it is one of the claims inside the key, which is
consistent with it being the project's public identifier while the key's signature is the secret.

**What it gives access to (tested in Phase 0, with package version 0.1.0; not repeated for 0.2.1).**
From an empty folder, with an empty npm cache and an empty user config,
`npm pack @graft/npm-quotapilot-fieldwork@0.1.0 --registry <that URL>` succeeded with no
credentials, both while the Gateway was running and after it was stopped (same checksum). So:

- anyone who knows the identifier can download the generated client package. That package describes
  the backend contract (method names and JSDoc text, now including the write methods). It contains
  no business logic, data or secrets;
- a fresh install by another developer **does need network access to this specific registry**, but
  needs no credentials and no running Gateway;
- to **run** the application they also need `gg.exe` and a GraftCode project key. With a different
  project the Gateway publishes to a different registry; `npm run graft:sync` then rewrites `.npmrc`
  and the lockfile entry, which shows up as a local change.

**Not verified.** How long GraftCode keeps a published package available; whether the identifier
allows anything beyond downloading packages; GraftCode's own position on publishing it. The registry
did not return an integrity hash, so the lockfile entry for the generated package has none: its
content is not pinned, and it changes whenever the backend contract is regenerated under the same version.

**Assessment for public GitHub publication.** No credential is exposed by committing `.npmrc` and the
lockfile, and they are needed for `npm install` to work, so they are kept. Publishing them does make
the generated client (the contract) downloadable by anyone, and the open points above are unconfirmed.
Before making the repository public: confirm with GraftCode that the identifier is meant to be public,
or publish from a separate GraftCode project used only for the public repository. Bump the backend
package version whenever the contract changes so the unpinned entry cannot drift silently; this is
why the package moved from 0.2.0 to 0.2.1 when the published method documentation changed.

**Re-checked on 4 December 2026 (Phase 4).** With an empty npm configuration (no credentials), `npm
view @graft/npm-quotapilot-fieldwork versions` against the registry in `.npmrc` lists all seven
published versions (0.1.0 to 0.4.0). The installed package (licence ISC) contains the generated client
only: method definitions and descriptions, no key, host or credential. The conclusion stands: the
identifier is not a secret, but it makes the contract downloadable by anyone, and **GraftCode's
confirmation is still needed before the repository is made public**, together with permission to
redistribute `docs/vendor/graftcode-rules/`. The repository remains private.

## Network exposure of the Gateway (checked 3 December 2026)

### What the Gateway does

- Gateway 1.5.1 has **no option to choose the listen address**. It listens on all network interfaces
  (observed for the demo instance on 3 December 2026, as printed by `npm run network:check`:
  `:::80`, which is the IPv6 any-address on port 80, and `0.0.0.0:81`). It is not bound to the
  loopback address and must not be described that way. The test instance does the same on 8090 / 8091.
- It has **no authentication**. Anything that can connect can call every public method of both
  classes through the Graft WebSocket or MCP, and open the Vision UI.
- Whether other machines can connect is decided only by the host firewall.

### Current state on this machine

- The product owner created the block rule `QuotaPilot-Gateway-Block-Inbound` on 3 December 2026.
  The project scripts did not create it.
- It was verified in the **effective** policy (PowerShell `-PolicyStore ActiveStore`): enabled,
  inbound, action Block, profile Any, protocol, local port and remote address Any, program this
  project's `gg.exe`, `PrimaryStatus` OK. Windows Firewall is enabled on the Domain, Private and
  Public profiles.
- The **two inbound Allow rules** for this project's `gg.exe` still exist (the TCP and UDP
  "Query User" rules, Public profile). The block rule overrides them.
- So `checkIsolation()` reports "verified" and `npm run network:check` exits 0.
- The isolated test instance starts with changes enabled in the write phases of the test runner.
- The demo instance reports isolation verified and **changes enabled**, since the product owner set up
  operator access (`npm run operator:set-code`) on 3 December 2026. No change has been saved in the
  demo workspace yet.
- **Not done:** no independent probe from a second device has been performed. Isolation from the
  local network is verified as configuration only. See "Limitation: no independent probe yet".

The project does not modify the firewall. `scripts/lib/network.mjs` only reads firewall state and
needs no elevation.

Evidence that the gate fails closed:

- Before the rule existed, every instance started read-only and refused even a genuinely signed
  grant with `WRITES_DISABLED`, through the generated client and through MCP. The evidence of those
  runs is kept in `logs/evidence/gate-closed-integration.json`, `gate-closed-e2e.json` and
  `gate-closed-verify-summary.json` (git-ignored).
- `tests/unit/network-gate.test.ts` (25 tests) gives the decision function every absent or invalid
  configuration, and each leaves isolation unverified: no rule, only allow rules, a disabled rule, a
  rule for another program, a rule for a copy of `gg.exe` in another folder, an outbound rule, an
  allow rule in place of a block rule, a rule for one or two profiles, for one protocol, for one
  port or for restricted remote addresses, a rule the firewall could not apply, the firewall off on
  a profile, a missing profile, unreadable state, malformed data, a platform other than Windows and
  an unknown executable path.
- Every run of the test runner still starts its read-only phase with `--read-only` and proves that
  all five mutations are refused.

### What the check does

`readFirewallState(exe)` reads, through PowerShell, the three firewall profiles and every firewall
rule whose program is this project's `gg.exe` (the absolute path in the project root). It reads the
**effective** policy, the ActiveStore, in which local rules are merged with any Group Policy, not
only the rules stored locally. A rule that is stored but not enforced therefore does not count.

`evaluateIsolation(exe, data, platform)` makes the decision from that state. It is a pure exported
function with no I/O, which is why every failing configuration can be unit-tested. It reports
"verified" only when both hold:

1. Windows Firewall is enabled on the Domain, Private and Public profiles.
2. An enabled inbound **Block** rule exists for that program that covers every profile, any protocol,
   any local port and any remote address. A rule whose `PrimaryStatus` is not OK (the firewall could
   not apply it) is treated as absent.

`checkIsolation(exe)` combines the two. Anything else leaves isolation unverified, including a block
rule that covers only some profiles, a firewall state that cannot be read, and any platform other
than Windows. `npm run network:check` prints the result, the rules found, the listeners of running
instances, the remediation (when isolation is not verified) and the rollback. It changes nothing and
exits 0 only when isolation is verified (`-- --json` for JSON).

"Verified" means the effective **configuration** on this machine was checked. It is not a connection
test from another machine.

### Web servers

The dashboard is a separate matter from the Gateway. `npm run dev` and `npm run start -w web` bind
`127.0.0.1` only. The end-to-end tests prove the binding for the two test web servers on ports 3100
and 3101 (`tests/e2e/states.spec.ts`, `tests/e2e/gateway-down.spec.ts`): a connection to `127.0.0.1`
succeeds and a connection to each of the machine's own non-loopback IPv4 addresses is refused. This
tests the binding of the web server. It says nothing about a firewall, and nothing about the Gateway.

### The fix (one time, by an administrator)

Already applied on this machine on 3 December 2026. On another machine, or after the project folder
moves, run in an **elevated** PowerShell:

```powershell
New-NetFirewallRule -Name "QuotaPilot-Gateway-Block-Inbound" -DisplayName "QuotaPilot AI: block inbound to Gateway (gg.exe)" -Direction Inbound -Action Block -Program 'E:\Event Files\05th_Dec_BuildWithoutAPI\quotapilot-ai\gg.exe' -Profile Any -Enabled True
```

Rollback:

```powershell
Remove-NetFirewallRule -Name "QuotaPilot-Gateway-Block-Inbound"
```

Scope and effect:

- The rule applies to this project's `gg.exe` path only. No other program, port or rule is changed.
  If the project folder moves, the rule no longer matches and must be recreated;
  `npm run network:check` prints the command with the current path.
- It blocks connections from **other machines** on every profile. A block rule overrides the existing
  allow rules, which can stay.
- Loopback traffic is not filtered by Windows Firewall, so the dashboard, generated Graft calls and
  local MCP clients keep working through `127.0.0.1`.

### Verification steps after the fix

State on this machine on 3 December 2026 is given after each step.

1. `npm run network:check` exits 0 and prints "RESULT: inbound access from other machines is BLOCKED
   by configuration on every firewall profile." **Done.**
2. `npm run operator:set-code` if operator access has not been set up yet: choose the access code at
   the hidden prompt. **Not done:** it is the product owner's action.
3. `npm run demo:reset -- --confirm` if the demo instance answers `DATA_SCHEMA_UNSUPPORTED`.
   **Done** (see below).
4. `npm run gateway:stop`, then `npm run gateway:start`. The output must say `changes: ENABLED`, and
   `npm run gateway:status` must show `"changesEnabled": true`. The dashboard's runtime bar then
   shows "Changes enabled". **Not yet:** the demo instance prints `changes: DISABLED (read-only) - no
   grant verification key was found. Set up operator access first: "npm run operator:set-code".`
   until step 2 is done.
5. `npm run verify`. The `writes` and `persistence` phases run, on the isolated test instance with
   its own disposable credentials, so they do not depend on step 2. **Done:** both phases ran against
   the real test Gateway for the first time on 3 December 2026. Results are in
   [TESTING_STRATEGY.md](TESTING_STRATEGY.md).
6. From a **second device** on the same network, while the Gateway is running:
   `Test-NetConnection <this machine's IP> -Port 81`. Expected: `TcpTestSucceeded : False`.
   **Not done.**

### The demo workspace (3 December 2026)

The demo workspace file left from Phase 0 was inspected before anything was changed. It was schema
version 1 and canonically identical to the committed Phase 0 seed: 8 projects, 52 snapshots,
synthetic, with no operator-entered data. With the product owner's authorisation it was backed up as
`fieldwork.backup-<timestamp>.json` beside the store (byte-identical to the old file) and reset with
`npm run demo:reset -- --confirm`.

The demo workspace is now schema version 2, dataset `quotapilot-synthetic-phase1`, revision 0, with
8 projects and 52 snapshots. This was verified through the generated Graft client on the demo
Gateway: 7 active projects, total target 5,300, net valid 3,025, 4 needing attention.

### Limitation: no independent probe yet

Step 6 has **not been performed**. A connection attempt from this machine to its own LAN address is
treated as local by Windows and proves nothing about the firewall, so the project cannot do it for
itself. Until someone runs the probe from another device, isolation rests on the effective firewall
configuration as read by `checkIsolation()`.

Relevant Gateway options seen in `gg.exe --help` (1.5.1), none exercised yet: `--methods` and `--types`
(limit what is hosted), `--GV 0` (do not host Vision), `--corsAllowedOrigins` / `--corsConfig`,
`--graftOnly`, and `--useContext`, which the help marks **deprecated** although GraftCode's assistant
rules still describe it as the way to read request headers.

## After changing the backend contract

1. Edit `services/fieldwork/index.js`. Keep the first JSDoc sentence meaningful: it is the whole MCP
   tool description. A read method goes in `FieldworkService` and ends its first sentence with
   `(read-only).`. A method that changes data goes in `FieldworkOperations`, takes `grant` as its
   last parameter, runs through `mutate()`, and states the grant requirement in its first sentence.
   Update the `READ_METHODS`, `PREVIEW_METHODS` and `WRITE_METHODS` lists.
2. `npm run gateway:stop`, then `npm run gateway:start`.
3. `npm run graft:sync`. Bump the backend package version when the contract changes, so the unpinned
   lockfile entry cannot drift silently.
4. Update `web/lib/schemas.ts`, `web/lib/server/fieldwork.ts` (reads and previews) or
   `web/lib/server/operations.ts` and the `Operation` type in `web/lib/server/grants.ts` (changes),
   the method lists and `WRITE_PARAMS` in `tests/integration/support.ts`, and the tests.
5. `npm run verify`.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `gateway:start` fails with launcher exit code 2 | Port 80 or 81 is in use by another program. Free it yourself or change the ports. The script stops nothing it did not start |
| `gateway:start` fails with launcher exit code 4 | The runtime mode or data store was refused (for example `QUOTAPILOT_MODE=test` on the demo instance, or a test store without its marker). Run `npm run gateway:run` to see the message |
| `gateway:start` times out | Missing or invalid `GC_PROJECT_KEY`; see the tail of `logs/gateway.log` |
| Dashboard shows "Fieldwork backend is not reachable" | Gateway not running: `npm run gateway:start` |
| `Type FieldworkService not found` | `GraftConfig.host` was left at `inmemory` |
| `npm install` cannot find `@graft/...` | `.npmrc` missing or pointing at another project: start the Gateway and run `npm run graft:sync` |
| A change answers `WRITES_DISABLED`; the runtime bar says "Read-only"; `gateway:start` prints `changes: DISABLED (read-only)` | The write gate is closed. The printed reason says which condition failed: network isolation not verified (`npm run network:check`, then the firewall fix), no grant verification key (`npm run operator:set-code`), or read-only requested (`--read-only` or `QUOTAPILOT_WRITES=disabled`). Restart the Gateway afterwards. On this machine today the demo instance prints the second reason, because operator access has not been set up |
| A change answers `VALIDATION_FAILED` and lists `UNKNOWN_FIELD` | The payload carries a field that is not part of it. Unknown fields are refused, never dropped. The message names the field and the accepted field it most likely stands for. Correct or remove it |
| Every call answers `DATA_SCHEMA_UNSUPPORTED` | The store was written by an older schema; schema versions are never upgraded silently. For a demo workspace left from an earlier phase: `npm run demo:reset -- --confirm` (the current file is backed up first). This was done for this machine's demo workspace on 3 December 2026 |
| A registration preview lists `INVALID_TIMEZONE` inside the Gateway for a zone that Node.js accepts elsewhere | The name is not in the fixed list in `services/fieldwork/src/timezones.js`. The embedded runtime cannot resolve zones through `Intl`, so the list is the only authority. Add the name to the list; do not replace the list with an `Intl` check |
| `test:integration` or `test:e2e` cannot start the test Gateway | Port 8090 or 8091 is in use by another program. Free it yourself, or set `QUOTAPILOT_TEST_GATEWAY_WS_PORT` / `QUOTAPILOT_TEST_GATEWAY_HTTP_PORT`. A test Gateway left by an earlier run is stopped by the runner itself |
| Sign-in page says "Operator access is not set up on this server" | `npm run operator:set-code`, then restart the Gateway and the dashboard (`npm run operator:init` also works and generates a code instead) |
| `npm run operator:set-code` exits 3 with "The hidden prompt needs a real terminal" | It was started without an interactive terminal. Run it yourself in a PowerShell window. Nothing was changed |
| Changes answer `GRANT_INVALID` after `npm run operator:init -- --rotate-keys` | The Gateway still holds the old public key. Restart the Gateway and the dashboard |
