# GraftCode integration

This records what was **actually observed** on this machine with GraftCode Gateway 1.5.1, not what the
documentation suggests. Anything not verified here is marked as such.

## Summary

| Item | Value |
|---|---|
| Gateway | **1.5.1**, native Windows `gg.exe` (x64), local. Banner: `Gateway 1.5.1 / Your code. Every language.` |
| Embedded runtime | Node.js 22.18 (`HypertubeNodejs2218RuntimeNative.dll`), unpacked to `.graftcode/1.5.1/` on first run |
| Hosted module | `services/fieldwork/package.json` (CommonJS, `main: index.js`) |
| Start command | `gg.exe .\services\fieldwork\package.json --port 80 --httpPort 81 --gatewayName quotapilot-ai` |
| Project key | `GC_PROJECT_KEY` in the Gateway process environment only (not on the command line) |
| Generated client | `@graft/npm-quotapilot-fieldwork@0.1.0`, from the project's `grft.dev` registry |
| Graft transport | WebSocket `ws://127.0.0.1:80/ws` |
| MCP endpoint | `http://127.0.0.1:81/mcp` (Streamable HTTP, protocol `2025-06-18`, server `graftcode-gateway` 0.1.0) |
| Other HTTP routes | `/status` (200 `OK`), `/GV` (Vision UI), `/npm` (install command), `/libraries` (contract JSON). `/npm` and `/libraries` also answer on port 80 |

Gateway 1.5.2 exists upstream. 1.5.1 was used because the binary was already on this machine and
nothing needed to be downloaded. Upgrading is untested.

## Running the Gateway

`scripts/gateway.mjs` wraps the binary:

| Command | Behaviour |
|---|---|
| `npm run gateway:start` | Checks ports 80/81 are free (exit 2 if not), starts the Gateway detached, waits up to 120 s until `/status` answers and MCP `initialize` succeeds, records pid and start time in `logs/gateway.pid.json` |
| `npm run gateway:status` | JSON status; exit 1 unless the process, `/status` and MCP are all healthy |
| `npm run gateway:stop` | Stops the process **only if** its pid, executable path and start time match the recorded ones (exit 3 otherwise). It never kills by name or port |
| `npm run gateway:run` | Foreground run (used by Playwright when no Gateway is running) |

Secret handling: the script reads `.env` itself, puts `GC_PROJECT_KEY` in the child environment,
removes `OPENAI_API_KEY` from it, and masks the key, its token part and anything JWT-shaped before
writing Gateway output to `logs/gateway.log`. Startup takes about 4 to 5 seconds
(`[5/5] Completed in 4.3s … Your module is ready to connect`).

Ports can be changed with `QUOTAPILOT_GATEWAY_WS_PORT` / `QUOTAPILOT_GATEWAY_HTTP_PORT`; the web server
then needs `QUOTAPILOT_GRAFT_HOST` / `QUOTAPILOT_MCP_URL` to match.

## How the Gateway maps the JavaScript class

Observed from the generated package and MCP `tools/list`:

- Each public static method of the exported class becomes one Graft method and one MCP tool of the same name.
- JavaScript values are typed `string | integer | number`. Every argument is required.
- The **first sentence** of the method's JSDoc becomes the MCP tool description.
- `@param` text becomes the description of that input-schema property.
- `@returns` text becomes the output-schema description.

Because structured types are not carried for an untyped JavaScript module, every method returns **JSON
text** in one envelope (`{ ok, data, meta }` or `{ ok:false, error, meta }`). GraftCode's own guidance
prefers typed DTOs and plain arrays; a TypeScript producer with DTO classes is an open design option
(see `docs/vendor/graftcode-rules/README.md`).

## Generated Graft client

Install command, copied from the Gateway log (also served at `http://127.0.0.1:81/npm`):

```
npm install --registry https://grft.dev/<registry-id>__graftcode @graft/npm-quotapilot-fieldwork@0.1.0
```

`npm run graft:sync` reads that line from `logs/gateway.log`, writes the scoped registry entry
`@graft:registry=https://grft.dev/<registry-id>__graftcode/` to `.npmrc` (refusing if the file contains
credentials), and installs the exact version into the `web` workspace. With a real project key the
registry ID stayed the same across Gateway restarts.

About the package: ESM with a CommonJS build, depends on `hypertube-nodejs-sdk` 3.2.1 (public npm),
exports `GraftConfig` and `FieldworkService` whose static methods return `Promise<string>`.

Configuration used (`web/lib/server/fieldwork.ts`), set once before the first call:

```ts
GraftConfig.host = "ws://127.0.0.1:80/ws";
GraftConfig.stateless = true;
```

`web/next.config.ts` lists the package and `hypertube-nodejs-sdk` in `serverExternalPackages` so
Next.js loads them from `node_modules` instead of bundling them.

### Proof that calls run remotely, not in memory

- `GraftConfig.host` defaults to `"inmemory"`. With that default the call **fails** with
  `Type FieldworkService not found`; there is no silent in-process fallback.
- `getServiceHealth` returns the pid and Node version of the process that executed it. Through the
  Graft it reports the **Gateway's pid** (equal to `logs/gateway.pid.json`) and **Node v22.18.0**, while
  the caller runs Node v24. The integration tests assert both.
- With the Gateway stopped, the client fails within milliseconds (`ECONNREFUSED`); the web app shows its
  error state. When the Gateway comes back the client reconnects without restarting the web server.
- The client prints `[GraftConfig] …` lines when it initialises. They contain no secrets.

## Native MCP

Verified with raw HTTP requests (`tests/support/mcp-client.ts`), no SDK and no model:

1. `initialize` → protocol `2025-06-18`, `serverInfo { name: "graftcode-gateway", version: "0.1.0" }`,
   capabilities `{ tools: { listChanged: true } }`, and an `Mcp-Session-Id` response header.
2. `notifications/initialized` → HTTP 202.
3. `tools/list` → six tools: `getServiceHealth`, `getPortfolioOverview`, `listProjects`,
   `getProjectDetails`, `getProjectSnapshots`, `getProjectPerformance`, each with the description and
   input schema derived from the JSDoc.
4. `tools/call` → `content[0].text` holds a **JSON-encoded string of the method's JSON text**, so it is
   decoded twice.
5. A backend error (unknown project) comes back as a normal tool result whose envelope has `ok: false`.

The integration tests assert that, for the portfolio, the project list and all eight projects, the
Graft result, the MCP result and a direct run of the calculation engine are identical. The discovery
and call traces are captured from real responses in `logs/evidence/integration-evidence.json`
(git-ignored); nothing is hand-written.

## Not verified / not attempted

- Calling the Graft directly from the browser (needs the Gateway reachable from the browser; GraftCode
  recommends HTTP/2 for header-carrying browser calls). The server-side client was chosen deliberately.
- `--graftOnly` (generate the client without hosting; the flag exists in 1.5.1), HTTP/2 and TCP servers,
  request headers and caller identity (`--useContext` is marked deprecated in 1.5.1), `--methods` / `--types`.
- Any authentication on the Graft WebSocket or the MCP endpoint. None is configured and none was observed.
- Gateway 1.5.2, Linux/macOS/Docker hosting, running more than one Gateway.
- Behaviour without a project key (GraftCode's rules say the registry ID then changes on every start).
- An MCP client driven by an AI model. No model call was made in Phase 0.

## The registry identifier (checked 3 December 2026)

`.npmrc` holds one line, `@graft:registry=https://grft.dev/<registry-id>__graftcode/`. The same
identifier appears once in `package-lock.json`, in the resolved URL of the generated package (together
with a second GUID for the package feed). Nothing else in the repository contains it.

**Credentials: none.** `.npmrc` has no `_auth`, `_authToken`, `_password`, username, or
`//host/:` entry. In `package-lock.json`, 528 of 529 resolved packages come from `registry.npmjs.org`
and one from `grft.dev`; no URL carries user information or a query string, all are HTTPS, and the
file contains no token-shaped text. The installed generated package (14 files) contains no secret value.

**What the identifier is.** A GUID that identifies this GraftCode project. It is not the project
key: it does not appear in the key text, but it is one of the claims inside the key, which is
consistent with it being the project's public identifier while the key's signature is the secret.

**What it gives access to (tested).** From an empty folder, with an empty npm cache and an empty user
config, `npm pack @graft/npm-quotapilot-fieldwork@0.1.0 --registry <that URL>` succeeded with no
credentials, both while the Gateway was running and after it was stopped (same checksum). So:

- anyone who knows the identifier can download the generated client package. That package describes
  the backend contract (method names and JSDoc text). It contains no business logic, data or secrets;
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
package version whenever the contract changes so the unpinned entry cannot drift silently.

## Network exposure of the Gateway (checked 3 December 2026)

- Gateway 1.5.1 has **no option to choose the listen address**. It listens on all interfaces
  (`0.0.0.0:80`, `[::]:80`, `0.0.0.0:81`).
- On this machine Windows Firewall has an inbound **Allow** rule for this project's `gg.exe` (Public
  profile, any port, any remote address) and the active network is on the Public profile. The rule was
  not created by the project scripts; it is the rule Windows adds when its firewall prompt is accepted.
- Result: other devices on the same network can reach the Graft WebSocket, the MCP endpoint and the
  Vision UI. Today that exposes six read-only methods over synthetic data and the contract. **It is not
  acceptable once write methods or real data exist.**

To restrict the Gateway to this machine, change that rule to Block from an elevated PowerShell opened
in the repository root (local calls through `127.0.0.1` keep working):

```powershell
Get-NetFirewallApplicationFilter -Program (Resolve-Path .\gg.exe).Path | Get-NetFirewallRule | Set-NetFirewallRule -Action Block
```

Relevant Gateway options seen in `gg.exe --help` (1.5.1), none exercised yet: `--methods` and `--types`
(limit what is hosted), `--GV 0` (do not host Vision), `--corsAllowedOrigins` / `--corsConfig`,
`--graftOnly`, and `--useContext`, which the help marks **deprecated** although GraftCode's assistant
rules still describe it as the way to read request headers.

## After changing the backend contract

1. Edit `services/fieldwork/index.js` (keep the first JSDoc sentence meaningful: it is the tool description).
2. `npm run gateway:stop`, then `npm run gateway:start`.
3. `npm run graft:sync` if the package version changed.
4. Update `web/lib/schemas.ts`, `web/lib/server/fieldwork.ts` and the tests.
5. `npm run verify`.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `gateway:start` exits 2 | Port 80 or 81 is in use by another program. Free it or change the ports |
| `gateway:start` times out | Missing or invalid `GC_PROJECT_KEY`; see the tail of `logs/gateway.log` |
| Dashboard shows "Fieldwork backend is not reachable" | Gateway not running: `npm run gateway:start` |
| `Type FieldworkService not found` | `GraftConfig.host` was left at `inmemory` |
| `npm install` cannot find `@graft/...` | `.npmrc` missing or pointing at another project: start the Gateway and run `npm run graft:sync` |
