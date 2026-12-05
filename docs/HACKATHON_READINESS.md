# Hackathon readiness (Phase 4)

Prepared on 4 December 2026 for the *Build Without APIs* AI Hackathon (5 December 2026, Paytm
Office, Noida; organised by EtriqAI Developers, powered by GraftCode). Branch
`feature/phase-4-hackathon-readiness`, started from `main` at `53f983c` (tree `c95cbff`, identical to
the verified Phase 3 implementation `5c9156e`). **Nothing in Phase 4 is committed, pushed or merged**
until the product owner has reviewed it.

Contents: [1 Two readiness states](#1-two-readiness-states) · [2 What Phase 4 changed](#2-what-phase-4-changed) ·
[3 Live AI readiness and the approval proposal](#3-live-ai-readiness-and-the-approval-proposal) ·
[4 Startup and offline readiness](#4-startup-and-offline-readiness) ·
[5 Demonstration preflight checklist](#5-demonstration-preflight-checklist) ·
[6 Security and privacy review](#6-security-and-privacy-review) ·
[7 Publication readiness](#7-publication-readiness) · [8 UI and UX audit](#8-ui-and-ux-audit) ·
[9 Rehearsal and verification](#9-rehearsal-and-verification) · [10 Limitations and next steps](#10-limitations-and-next-steps)

## 1. Two readiness states

| State | Status | Why |
|---|---|---|
| **Local demonstration readiness (mock mode)** | **Ready, subject to the preflight in section 5.** Accepted by the product owner on 4 December 2026 for local mock-mode hackathon readiness | Dashboard, analytics, deterministic recovery simulation, the copilot with real native MCP tool calls, and the operator-approved internal action workflow all work and are verified (section 9). The demo path was rehearsed in Playwright on an isolated store with the seed's figures. One operational dependency: the Gateway contacts GraftCode's service when it **starts** (section 4), so it must be started while online and left running |
| **Live AI readiness** | **One case validated; broader reliability not established** | The first two authorised live runs of L01 (`gpt-6.1-terra`, after the Phase 4 merge) were **rejected by validation**: first `SIMULATION_NOT_FOUND`, then `SIMULATION_MISMATCH` (approvals put where conditions belong). After the simulation-reference fix (pull request 5) and the authoritative output contract (section 3.8, pull request 6), the **third L01 run was COMPLETED and VALIDATED**: three provider requests, six successful read-only native MCP calls, no mutation tool, both non-extension scenarios infeasible with the simulator's confirmed shortfall of 111. Still unverified: other cases (L02, L03), portfolio reasoning, stale-data handling and live extension scenarios; the prose contradiction checks are English-only and pattern-based. The demonstration runs in mock mode. Every further paid run needs a new approval. Mock execution does not establish live reasoning quality |

## 2. What Phase 4 changed

No new product scope. Each change is listed with its reason.

| Change | Files | Why | Test |
|---|---|---|---|
| **Live provider makes no automatic retry**; one provider request may not outlive the investigation deadline | `web/lib/copilot/engine.ts` (`createLiveProvider`), `web/package.json` (`openai` 7.69.0 declared: the version already installed through the SDK; lockfile changes by one line) | The OpenAI client the SDK built by default retries a failed request twice, so one model turn could be up to **three** paid HTTP requests. Phase 3 documented "no automatic retry", which was true of the application, not of the client underneath | `tests/unit/copilot-live-readiness.test.ts`: the real SDK and OpenAI client over a fake HTTP transport; HTTP 500, 429 and 503 are each sent **once** (the test fails with 3 sends when the fix is removed, checked); and the exact Responses request is captured without reaching OpenAI |
| Live harness: run named cases (`--case L01`, `--case L02,L03`) | `scripts/live-eval.mjs`, `tests/live/live-eval.test.ts` | The earlier procedure (one case, then three) repeated the first case: up to 16 model turns instead of 12. Named cases run each case once. The per-case record now includes the limits it ran under | Checked that the harness still refuses without activation and refuses repeated, unknown or mixed case arguments (no model called) |
| Simulator states the **distinct-respondent assumption** when capacity from more than one vendor is added | `services/fieldwork/src/recovery.js` | The rule existed in code and in the copilot's text, but the simulator's own output never said it | `services/fieldwork/tests/recovery.test.js` (2 tests) |
| Simulator shows **uncertainties and assumptions openly**; only the evidence and version line stays collapsed | `web/app/projects/[projectId]/recovery/page.tsx` | They were inside one collapsed panel: material uncertainties must not be hidden | `tests/e2e/demo-rehearsal.spec.ts` |
| Copilot mock summary in plain words, answering the question directly; codes kept in brackets for traceability | `web/lib/copilot/mock.ts` | "is FEASIBLE_IF_APPROVED, subject to CLIENT_APPROVAL and BUDGET_CONFIRMATION" is not readable for a project manager. It now says, where true, that no scenario without a hypothetical change closes the gap, and that the conditions have not been given. The sentence repeats the simulator's statuses; the template decides nothing | Evaluation E11 (expected wording updated, now also requires "which have not been given"); rehearsal spec |
| Attention-queue evidence formatting | `web/components/analytics/AttentionQueue.tsx` | "Observed 20.4 percentage of gross completes · threshold 8 percentage of gross completes" now reads "Observed 20.4% · threshold 8% (percentage of gross completes)". Formatting only: values are the backend's | Rehearsal spec |
| Portfolio note no longer shows a field name | `services/fieldwork/src/analytics.js` | "counted in projectsReporting" leaked an internal field name into the UI | Rehearsal spec |
| Sidebar label | `web/components/Navigation.tsx` | Said "Phase 3" | n/a |
| MCP connect diagnostic | `web/lib/copilot/mcp.ts` | A failed MCP connection was turned into `GATEWAY_UNAVAILABLE` without any log line, so the one occurrence in verification run 1 (section 9) could not be diagnosed. Now the server logs the error's class and code only | Run 2 |
| **Demonstration rehearsal** in Playwright | `tests/e2e/demo-rehearsal.spec.ts`, `playwright.config.ts`, `scripts/run-tests.mjs` | Rehearses the script scene by scene on the seed's figures, comparing with the backend, recording nothing; screenshots `demo-01` to `demo-08` | It is the test |
| Documentation | this file, `DEMO_SCRIPT.md`, `HACKATHON_SUBMISSION.md`, `PITCH_OUTLINE.md`, and updates listed in DEVELOPMENT_PROGRESS.md | Stale Phase 3 status corrected first (README, CLAUDE.md, DEVELOPMENT_PROGRESS.md, PHASE3_AI_COPILOT.md); README's "27 methods" corrected to 32 | n/a |

No contract change: no method, argument or return shape changed, so the generated client did not
need synchronising (the backend's version stays 0.4.0). The two backend changes are a text in a
response and an extra sentence in a simulation's `assumptions` list; outcomes, conditions, figures and
uncertainty codes are unchanged. The demo Gateway was restarted once to load them; the demo
workspace was not reset or written (fingerprint identical before and after, section 9).

## 3. Live AI readiness and the approval proposal

### 3.1 Review of the live path (no model call made)

| Requirement | Finding | Evidence |
|---|---|---|
| Model explicitly configured | Yes. `OPENAI_MODEL` is required and validated; no default model, the SDK's own default is never used | `web/lib/copilot/config.ts` |
| No silent provider fallback; no fallback to mock | Yes. A missing setting is `AI_LIVE_NOT_CONFIGURED`; nothing runs | `copilot-boundary.test.ts` ("execution modes") |
| External tracing disabled | Yes: globally and per runner; the request carries `tracing: false`; measured outside the test environment | `copilot-boundary.test.ts`, `tests/support/tracing-probe.mjs` |
| Live mode needs explicit authorisation | Four settings (`AI_MODE=openai`, `OPENAI_MODEL`, `OPENAI_API_KEY`, `AI_LIVE_CONFIRM=I_APPROVE_PAID_MODEL_CALLS`); the harness also needs `--confirm-paid-run`; the dashboard also needs a signed-in operator | `scripts/live-eval.mjs`, `config.ts` |
| Evaluation Gateway isolated and read-only | Yes: own instance on ports 8090/8091, temporary copy of the synthetic seed, `--read-only`; the demo workspace is fingerprinted before and after | `scripts/live-eval.mjs` |
| Provider errors handled safely | Yes: `MODEL_REQUEST_FAILED`, provider text not shown, nothing recommended or proposed | `copilot-boundary.test.ts`, new fake-transport tests |
| No credentials in tool arguments, logs, prompts or context | Yes: the captured HTTP request has the key only in the `authorization` header; no signing material, path or project key in the body | `copilot-live-readiness.test.ts` |
| **Automatic provider retries** | **Were enabled by default (2 retries per request). Fixed in Phase 4: 0.** The SDK runner's own retries are opt-in (`modelSettings.retry`) and are not configured | `engine.ts` `createLiveProvider`; fake-transport tests |
| Structured output and tool schemas | 10 function tools, `strict: true`, flat string parameters; output `json_schema` `strict: true`, structure only. The request goes to `POST /v1/responses` with `max_output_tokens`, `parallel_tool_calls: true`, no temperature, no streaming | Captured request in `copilot-live-readiness.test.ts` |
| Data retention at the provider | The request does not set `store`, so the provider's default retention for Responses applies. All data is synthetic. Setting `store: false` was considered and **not** done: with reasoning models it needs encrypted reasoning items passed back, an untested change the day before the event | Recorded here as a decision for the product owner |

### 3.2 Terms used

| Term | Meaning here | Bound |
|---|---|---|
| Investigation | One question answered end to end | Number of `--case` identifiers (harness); `AI_LIVE_MAX_RUNS` per web server process (dashboard) |
| Model turn | One model response in the SDK loop (tool requests, or the final answer) | `AI_MAX_MODEL_TURNS` (SDK `maxTurns`) |
| Provider request | One HTTP request to OpenAI | Equal to model turns now that client retries are 0 |
| Retry | A repeated provider request after a failure | 0 (client) and none configured (SDK runner) |
| Tool invocation | One native MCP call to the local Gateway; not billed by OpenAI, but its result is sent back as **input tokens** on every later turn | `AI_MAX_TOOL_CALLS`; each result at most 14 KB to the model |

None of these is a spending cap. Spending depends on tokens, which the application bounds only
indirectly. A request aborted at the deadline may still be processed and charged.

### 3.3 Measured request sizes (mock plans, no provider)

The base request (instructions, question, ten tool definitions, output schema) is about **11,250
characters**. Using the mock planner's own tool plan as a stand-in for a model that plans similarly:

| Case | Tool calls | Model turns | Input characters per turn | Total input characters | Final output characters |
|---|---|---|---|---|---|
| L01 QP-2602 deadline recovery | 10 | 3 | 11,249 / 45,203 / 73,106 | 129,558 | 8,734 |
| L02 QP-2606 insufficient evidence | 6 | 2 | 11,253 / 31,159 | 42,412 | 2,437 |
| L03 Portfolio prioritisation | 4 | 3 | 11,245 / 27,137 / 43,303 | 81,685 | 4,975 |

Tokens are estimated at 3.5 characters per token for this JSON-heavy text (an assumption, not a
measurement): L01 ≈ 37,000 input tokens. A model that plans differently will differ.

**Upper bound per investigation**, independent of planning: every later turn can carry the base
request plus 12 tool results of at most 14 KB, about 180,000 characters (≈ 51,000 tokens). With 5
turns: 11,250 + 4 × 180,000 ≈ 731,000 characters ≈ **209,000 input tokens**, and at most 5 ×
`AI_MAX_OUTPUT_TOKENS` output tokens. No single request approaches the 272K long-context price
threshold.

### 3.4 Recommended model, compatibility and pricing

Official sources read on 4 December 2026: <https://developers.openai.com/api/docs/pricing>,
<https://developers.openai.com/api/docs/models/compare> and the per-model pages for `gpt-6-luna`,
`gpt-5.6-luna` and `gpt-5-nano`. Prices are standard tier, short context, per million tokens.

| Model identifier | Input | Cached input | Output | Compatibility stated by OpenAI | Note |
|---|---|---|---|---|---|
| **`gpt-6.1-terra` (recommended)** | $1.00 | $0.05 | $5.00 | Not re-read on its own page today; the pricing page lists it in the current GPT-6 family | Middle tier. This task needs precise structured output that cites application-issued evidence references across ten strict tools; a rejected draft costs the run and proves little |
| `gpt-6-luna` (cheapest current) | $0.10 | $0.01 | $0.50 | Responses API, function calling, structured outputs, streaming, reasoning (effort `none` to `max`, default `medium`); context 1,050,000; max output 128,000 | Ten times cheaper; higher risk of rejected drafts. A reasonable first probe of **schema compatibility** only |
| `gpt-6.2-sol` | $2.00 | $0.10 | $10.00 | Compare page: Responses, chat completions, batch; streaming, function calling, structured outputs | Higher tier, not needed for a smoke test |

Before approving, open the recommended model's own page and confirm it lists the Responses API,
function calling and structured outputs; that page was not read today. The pricing page does not
state how reasoning tokens are billed; OpenAI's reasoning documentation has billed them as output
tokens, and this proposal assumes so. The application sets no reasoning effort, so the model's
default applies.

### 3.5 Proposed bounded smoke test (for approval; not executed)

| Item | Proposal |
|---|---|
| Model | `gpt-6.1-terra` (alternative: `gpt-6-luna` for a cheaper first schema probe) |
| Investigations | **At most 3**, each once: L01 (QP-2602 deadline recovery), then, only if L01 passes the stop conditions, L02 (QP-2606 insufficient evidence) and L03 (portfolio prioritisation) |
| Model turns per investigation | **5** (`AI_MAX_MODEL_TURNS=5`). Why not 4: the mock needs 3 turns for L01; a model that adds one discovery round needs 4, which leaves no headroom, and reaching the limit makes the case an evidence-only result that proves little. Alternative if the product owner prefers: 4 |
| Provider requests | **At most 15** (3 × 5), or 12 with 4 turns. One attempt per turn: client retries are 0 |
| Tool calls | **12** (`AI_MAX_TOOL_CALLS=12`, the default). L01's mock plan made 10; 8 would be too low for a model that plans like it |
| Output tokens | `AI_MAX_OUTPUT_TOKENS=8000` per request (the allowed maximum; default 4,000). L01's final answer is about 2,500 visible tokens, and a reasoning model spends part of the limit before it writes; a truncated answer is rejected. Alternative: keep 4,000 and record truncation as a finding |
| Deadline | `AI_DEADLINE_SECONDS=90` (default 60). Reasoning across 4 or 5 turns may exceed 60 s; the harness's per-case test timeout is 120 s, so 90 keeps the application's deadline the one that fires |
| Input-token consideration | Every later turn re-sends earlier tool results. Measured L01-like plan ≈ 37,000 input tokens; upper bound ≈ 209,000 per investigation (section 3.3). Prompt caching may lower the cost of repeated prefixes; not relied on |
| Estimated cost, `gpt-6.1-terra` | Typical L01-like case: ≈ $0.04 input + $0.02 to $0.06 output (3,000 to 12,000 output tokens incl. reasoning) ≈ **$0.06 to $0.10**. Worst case per investigation: 209,000 × $1/M + 40,000 × $5/M ≈ **$0.41**. Three cases: typical ≈ $0.15 to $0.30, worst case ≈ **$1.23** |
| Estimated cost, `gpt-6-luna` | About one tenth: worst case ≈ $0.04 per investigation, $0.13 for three |
| **Proposed spending allowance** | **USD 2.00** for the smoke test. This is an **allowance, not an enforced limit**: the application cannot stop spending at a dollar amount (section 3.5.1) |
| Timeout and cancellation | The deadline aborts the run locally; a request already sent may still be charged. Pressing Ctrl+C on the harness may leave the isolated test Gateway running: stop it with `node scripts/gateway.mjs stop --instance test` |
| Stop conditions (do not retry; investigate first) | The provider refuses the tool or output schema (HTTP 400); `MODEL_REQUEST_FAILED`; any attempted call outside the allowlist (`MUTATION_TOOL`, `PREVIEW_TOOL`, `READ_TOOL_NOT_ALLOWLISTED`, `UNKNOWN_TOOL`); measured tokens indicating the ceiling would be passed by the next case; `TURN_LIMIT_REACHED` or `INVESTIGATION_TIMEOUT` on L01 (record it; do not raise limits without a new approval) |

**Decision recorded (4 December 2026):** the product owner accepted `gpt-6.1-terra` as the preferred
candidate and the limits above. **Paid execution is not yet authorised**: it needs a separate,
explicit approval.

#### 3.5.1 Projected cost versus enforced bounds

| Bound | Enforced? | By whom |
|---|---|---|
| Investigations per run | **Yes**: exactly the named cases (`--case L01` runs one) | The harness |
| Provider requests per investigation | **Yes**: at most `AI_MAX_MODEL_TURNS` (5), because the client makes no automatic retry and the SDK runner's retries are not configured | The SDK runner (`maxTurns`) and the OpenAI client (`maxRetries: 0`) |
| Tool calls per investigation | **Yes**: 12; the 13th is refused without calling the Gateway | The invocation guard |
| Output tokens per request | **Yes**, as a request parameter: `max_output_tokens` 8,000, applied by the provider (reasoning tokens included, as assumed in 3.4) | The provider |
| Time per investigation | **Yes**, locally: 90 s, then the run is aborted. A request already sent may still be processed and billed | The engine |
| Input tokens | **No hard limit.** Bounded only indirectly by the tool-call limit and the 14 KB cap per tool result (upper bound ≈ 209,000 per investigation, section 3.3) | n/a |
| **Dollars** | **No.** The $1.23 worst case and the $0.15 to $0.30 typical range are **projections** from today's list prices and the bounds above, not limits | Only the provider account can enforce money |

**Spending protection before any paid run (product owner):**

1. Ordinary OpenAI **project budgets and usage alerts are not necessarily hard spending limits**: an
   alert notifies, and a budget may not stop requests at the threshold. Do not rely on one as a cap.
2. Where the OpenAI account offers it, configure an **enforced spending limit** on the project used
   for this test, or on a **dedicated API key created only for this test** (and revoke that key
   afterwards). Even an enforced limit may take effect with a delay, so a request in flight, or a few
   requests, can pass it.
3. Keep the run small enough that the computed worst case ($1.23 for three cases; $0.41 for L01
   alone) stays under the allowance even if enforcement lags: this is why L01 runs alone first.
4. Check the account's usage page after L01 and compare it with the token usage the harness recorded.

### 3.6 Exact commands for L01 (not executed; run only after explicit approval)

Run in a **new** PowerShell window, in the repository root. The settings exist only in that window's
environment: `.env` is not edited, so the dashboard stays in mock mode, and closing the window removes
them. The API key is read from `.env` by the harness; it is never typed, printed or inspected.

Preconditions (each prints a result, none prints a secret):

```powershell
Set-Location "E:\Event Files\05th_Dec_BuildWithoutAPI\quotapilot-ai"
```
```powershell
node scripts/gateway.mjs status --instance test
```
(expected: JSON with `"running": false`; if it says `true`, stop it with `node scripts/gateway.mjs stop --instance test`)
```powershell
(Select-String -Path .env -Pattern '^\s*(AI_MODE\s*=\s*openai|AI_LIVE_CONFIRM\s*=)').Count
```
(expected: `0`, so `.env` itself does not switch live mode on; prints a count only)

Activate for this window only, then run L01 alone:

```powershell
$env:AI_MODE = "openai"; $env:OPENAI_MODEL = "gpt-6.1-terra"; $env:AI_LIVE_CONFIRM = "I_APPROVE_PAID_MODEL_CALLS"; $env:AI_MAX_MODEL_TURNS = "5"; $env:AI_MAX_TOOL_CALLS = "12"; $env:AI_MAX_OUTPUT_TOKENS = "8000"; $env:AI_DEADLINE_SECONDS = "90"
```
```powershell
npm run eval:live -- --confirm-paid-run --case L01
```

Expected: the harness prints `PAID RUN: 1 live investigation(s) (L01) with model "gpt-6.1-terra"…`,
starts an isolated read-only test Gateway, runs L01, stops the Gateway and checks the demo workspace
fingerprint. Then read `logs/evidence/copilot-live-eval.json` (status, validation, problems, tools,
usage, duration, limits) and stop for review. **L02 and L03 are not run until L01 has been reviewed
and the product owner says so**; the command would then be
`npm run eval:live -- --confirm-paid-run --case L02,L03`.

Restore mock mode (same window), and confirm:

```powershell
Remove-Item Env:AI_MODE, Env:OPENAI_MODEL, Env:AI_LIVE_CONFIRM, Env:AI_MAX_MODEL_TURNS, Env:AI_MAX_TOOL_CALLS, Env:AI_MAX_OUTPUT_TOKENS, Env:AI_DEADLINE_SECONDS -ErrorAction SilentlyContinue
```
```powershell
npm run eval:live -- --case L01
```
(expected: `NOT RUN … missing: AI_MODE=openai …`, exit code 2, nothing called)
```powershell
node scripts/gateway.mjs status --instance test
```
(expected: `"running": false`). Then close the window. A dashboard started afterwards with
`npm run dev` shows "Mock mode". If a dedicated API key was created for the test, revoke it.

Using live mode in the dashboard for the demonstration is a separate decision: the same variables
set before `npm run dev`, a signed-in operator, and the badge reading "Live AI mode · model".

### 3.8 L01 result (4 December 2026) and the fix

Run once, as approved and with an enforced spending limit confirmed by the product owner: harness exit
**1**. The provider **accepted** the tool and output schemas (3 turns, final output parsed); 6 read-only
tool calls, all successful, no preview or mutation tool; 19,139 input and 1,565 output tokens (≈ $0.027
at list price); 30.6 s. The draft was **rejected** (`SIMULATION_NOT_FOUND` ×2) and the answer fell back
to evidence only: **not a success**. The model's own answer could not be assessed, because it was
discarded and only problem codes were recorded.

Cause and fix: the validator requires `simulationRef` to be the `"invocation"` value of a simulation
(`"E6"`), and nothing told the model so. The instructions and the provider-facing output type now state
it, the harness now records each problem's location and message, and contract tests cover it; the
validator stays exact. Details, evidence and cleanup checks: "Live evaluation L01" in
[DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md). That fix was merged (pull request 5).

**Run 2** (same model and limits, one run, ≈ $0.033): simulation references and statuses were now
correct, but validation rejected both options with `SIMULATION_MISMATCH`: the model listed required
external approvals (`COMMERCIAL:INCREMENTAL_COST`, `VENDOR:CONFIRM_CAPACITY`) as outstanding conditions,
which were empty. Everything else in the draft passed.

**Response: field ownership, not another instruction.** The model was being asked to copy values the
simulator owns, and each imperfect copy rejected an otherwise valid answer. A recovery option now asks
the model only for `simulationRef`, `recommendation`, `title` and `rationale`; the application takes the
status, conditions, approvals, uncertainties and figures from the simulation, and rejects a rationale
that contradicts them. Details: "Authoritative simulation output" in
[DEVELOPMENT_PROGRESS.md](DEVELOPMENT_PROGRESS.md). A re-run of L01 alone needs a new approval; L02 and
L03 remain on hold.

### 3.7 Acceptance for live readiness

Record each honestly in DEVELOPMENT_PROGRESS.md as live-model evidence, separate from the
deterministic evaluation: the provider accepts the tool and output schemas; the model executes only
allowlisted read tools; evidence references and structured facts validate; recovery stances match
the simulations; conditions and uncertainties are shown; abstention on QP-2606; no claim of an
external approval or action; token usage and duration recorded; and the answer is useful to a
fieldwork manager. An evidence-only result shows safe failure handling, not live reasoning.

## 4. Startup and offline readiness

| Component | Needs the internet? | Evidence |
|---|---|---|
| Browser pages | **No.** Every request observed while browsing all modules went to `localhost` (no web fonts, CDN or analytics) | Browser network log, 4 December |
| Mock-mode copilot | **No.** The deterministic planner calls only the local Gateway's MCP endpoint | `engine.ts`; test environment |
| Gateway while running | **No connection observed.** The demo Gateway held only loopback connections while serving | `netstat` sampling, 4 December |
| **Gateway startup** | **Yes, at least attempted.** Its log shows "[5/5] Sending your module definition", and during the start of an isolated test instance `gg.exe` opened HTTPS connections to `grft.dev` (150.171.109.131) and to 20.215.168.230 | `netstat` sampling during an isolated read-only test start |
| Gateway startup **without** internet | **Unverified.** A test with `HTTPS_PROXY`/`HTTP_PROXY` pointed at a closed port was inconclusive: `gg.exe` ignored the proxy and connected directly. Cutting the network or changing the firewall to test it was out of scope | Probe script in the session scratch folder; not committed |
| `npm install` | Yes (npm and the GraftCode registry). `node_modules` is installed; do not reinstall at the venue | |
| Live AI mode | Yes (OpenAI) | |
| Next.js telemetry | Next.js may send anonymous telemetry; failure does not block. `npx next telemetry disable` turns it off (a user setting; not changed here) | Next.js default behaviour |

**What this does and does not establish.** Gateway startup makes external connections. A completely
offline Gateway start is **unverified**. Sampling connections while the Gateway runs is **not proof of
offline operation**: it shows that no remote connection was open during those seconds, not how the
Gateway behaves when the network disappears (a network drop during a running session was not tested).
The application is not described as offline-capable.

**Consequence for the demonstration:** start the Gateway while the machine is online (at home or on
a reliable connection), confirm it is ready, and **do not stop or restart it at the venue**. `npm run
dev` reuses a running Gateway. Production-style startup (`npm run build`, then `npm run start`) was
verified against the demo Gateway for reads and mock mode; **operator sign-in under that startup was
not exercised and must be checked in the preflight**.

**Recommended contingencies:** a **mobile hotspot** (so the Gateway can be restarted online if it
stops), and a **recorded demonstration** of the script, made beforehand on the demo workspace in mock
mode without recording an action, with the access code never on screen.

Processes and ports: Gateway (`gg.exe`, WebSocket 80, HTTP/MCP 81, all interfaces, inbound blocked by
the firewall rule), dashboard (Next.js on 127.0.0.1:3000). The firewall rule
`QuotaPilot-Gateway-Block-Inbound` must stay in place; `npm run network:check` reports it.

## 5. Demonstration preflight checklist

**The evening before (online):**

1. `git status`: on `feature/phase-4-hackathon-readiness` (or `main` if merged), clean apart from reviewed work.
2. `npm run network:check`: exits 0 ("isolation verified").
3. `npm run gateway:status`; if not running, `npm run gateway:start` and wait for "ready". Check "changes: ENABLED" only if recording an action is planned.
4. `npm run dev`; open <http://127.0.0.1:3000>. Header: "Gateway connected · Graft + MCP (32 tools)", "Demo workspace · Demo reference time: 5 Dec 2026, 05:00 UTC" (after the refresh below; before it, 3 Dec 2026, 09:00 UTC with the same figures), the copilot badge "Mock mode".
5. Walk through `docs/DEMO_SCRIPT.md` once without signing in. Run the QP-2602 investigation; it should show 10 real native MCP tool calls.
6. Confirm the demo workspace is unchanged: Recovery Actions shows "0 of 0 recorded"; the Command Centre shows QP-2602 first.
7. Sign in once as operator **off camera** to confirm the access code works, then sign out. Never type the code while screen sharing or recording; the field is masked, but keystrokes and password managers can show.
8. Leave the Gateway running. Keep the laptop on mains power; disable sleep.
9. Charge, and keep a copy of the screenshots in `test-results/screenshots/demo-*.png` as a fallback slide set (they come from the isolated test store with the seed's figures).
10. Record the demonstration once (mock mode, no action recorded, access code never on screen) as a fallback video, and set up and test the mobile hotspot.
11. If you will use the production-style start at the venue, sign in once under it now; that path was not exercised.

**Refreshing the demo workspace to the 5 December reference time (needs the product owner's approval):**

The demo workspace keeps serving its saved file (`services/fieldwork/data/fieldwork.json`) until it is
replaced, so the new demo seed (`data/demo-seed.json`, reference time 5 December 2026 05:00 UTC) shows
only after a reset. Inspected on 5 December 2026 before any change: revision 0, no audit event, no
recovery action, no import, no soft-launch review, no store generation; its content equals the
fixture seed, so no operator-created record would be lost. The reset still replaces the file and
gives the workspace a new store generation, so it is done only with approval:

1. `npm run gateway:status`: running, mode demo. Leave it running (it reads the file on every call).
2. Optional extra copy: `Copy-Item services/fieldwork/data/fieldwork.json services/fieldwork/data/fieldwork.pre-refresh.json`.
3. `npm run demo:reset -- --confirm`. It first copies the current file to
   `fieldwork.backup-<timestamp>.json` beside it, then writes the demo seed (8 projects, 52 snapshots,
   "demo reference time 2026-12-05T05:00:00Z"). Another reference time can be chosen with
   `--reference-time=2026-12-05T07:00:00Z` (whole minutes, UTC); every synthetic timestamp moves with it.
4. Reload the dashboard: "Demo reference time: 5 Dec 2026, 05:00 UTC"; 7 active projects, 3,025 of
   5,300, 4 need attention, 6 fresh and 1 stale; QP-2602 first, shortfall 231.
5. To undo: stop nothing, copy the backup back over `fieldwork.json`, then run
   `npm run store:rotate-generation -- --confirm`.

**At the venue:**

1. Do not run `npm install`, `gateway:stop`, `demo:reset` or `graft:sync`.
2. If the dashboard is not running: `npm run dev` (reuses the Gateway).
3. Check the header (connected, 32 tools, demo workspace, mock mode).
4. Close notifications; zoom the browser to 110–125% for the projector if needed.
5. If the Gateway is down: connect the laptop to the **mobile hotspot** and start it (`npm run gateway:start`). If that is not possible, play the **recorded demonstration**, or present from the `demo-*` screenshots, and say which it is. Do not claim a live run.

**Fallback order:** (1) live AI mode, only if separately approved and validated; (2) **mock mode with
real GraftCode MCP execution**, labelled "Mock mode" on screen; (3) screenshots, stated as such.
Mock output is never presented under a live label, and the application cannot do so: the label comes
from the server's configuration.

## 6. Security and privacy review

Focused release review on 4 December 2026. A clean result here is not proof of application security.

| Check | Result |
|---|---|
| Repository visibility | **Private** (`gh repo view`: `PRIVATE`). Not changed |
| Synthetic data only; no respondent-level data | Yes: aggregate fieldwork figures of 8 fictional projects; no respondent records exist in the model |
| Secrets ignored | `.env`, `.quotapilot/`, `gg.exe`, `.graftcode/`, `logs/`, `test-results/`, `playwright-report/`, `web/.next/` are ignored and untracked (checked with `git check-ignore`) |
| Credentials in tracked files and history | None found: the whole history (9 commits, all branches) has no key-shaped text (OpenAI, GitHub, AWS, private keys, assigned `GC_PROJECT_KEY`/`OPENAI_API_KEY` values) and never added `.env` or `.quotapilot/`. `npm run security:scan` passed (section 9) |
| Credentials in client bundles | Checked by `security:scan` on the production build (section 9). No `NEXT_PUBLIC_` variable exists (the two occurrences are comments) |
| Operator access code | Never read, printed or logged by this work. The sign-in field is `type="password"`, `autocomplete="current-password"` |
| Signing material and AI context | No grant, approval, key or path in what a model receives (captured request, section 3.1) |
| AI tool boundary | Ten read-only tools; SDK filter, offer and invocation guard; deny by default (Phase 3 tests, unchanged and passing) |
| Tracing | Disabled (unchanged) |
| Unrestricted HTML | No `dangerouslySetInnerHTML` anywhere in `web/`; model text is rendered as React text |
| Approval boundary | Authenticated operator, same-origin check and CSRF token on every changing Server Action; atomic expected revision, store generation, execution-time expiry, persistent replay protection, action and audit event in one atomic save: unchanged and tested (sections 9 and PHASE3_AI_COPILOT.md section 13) |
| Network restriction | Firewall rule in place (`network:check`). No independent probe from a second device has been performed |
| Dependency audit | `npm audit`: 0 vulnerabilities; `npm audit --omit=dev`: 0 vulnerabilities. The `tar` 8.1.2 override for `@openai/agents-core` is still required (the SDK 0.23.1 still pins `tar` 7.5.22) and still guarded by `dependency-surface.test.ts` |
| `git diff --check` | Clean (section 9) |
| Production readiness | **Not claimed.** Local, single-user, synthetic-data MVP |

## 7. Publication readiness

**Assessment: not yet safe to make public without decisions by the product owner and confirmation
from GraftCode.** For the hackathon, submit the private repository (or a recorded demonstration)
unless the organisers require a public link.

| Item | Finding | Needed before publishing |
|---|---|---|
| GraftCode registry identifier | `.npmrc` and `package-lock.json` contain the project's `grft.dev` registry identifier. Re-checked today: with an empty npm configuration (no credentials) anyone can list all 7 published versions of `@graft/npm-quotapilot-fieldwork`; earlier `npm pack` downloads also worked anonymously. The package holds the generated client only (method definitions and descriptions, licence ISC), no key or host | **GraftCode's confirmation** that publishing the identifier is acceptable and what else it permits (it is not an API key, but that alone does not make it safe); alternatively replace it with a placeholder and document `npm run graft:sync` |
| `docs/vendor/graftcode-rules/` | GraftCode's official assistant rules, kept unmodified | GraftCode's permission to redistribute them publicly, or remove them from a public copy |
| `gg.exe` and `.graftcode/` | Not tracked | Keep untracked; redistribution follows GraftCode's terms |
| Commit metadata | 6 of 9 commits carry the owner's personal e-mail address as author; 3 use the GitHub no-reply address | Decide whether that is acceptable; rewriting history is **not** proposed |
| Local paths | `docs/GRAFTCODE_INTEGRATION.md` (firewall command) contains this machine's absolute project path | Replace with a placeholder in a public copy |
| Licence | The repository has no LICENSE; the two workspace packages declare none (all rights reserved by default). Production dependencies are permissive (MIT, ISC, Apache-2.0, BSD, BlueOak, CC-BY-4.0, Python-2.0); `@img/sharp-win32-x64` ships libvips under LGPL-3.0 | Choose a licence |
| Synthetic data provenance | Generated by `services/fieldwork/tools/build-seed.js`; client, vendor and project names are invented | Keep the "fictional" labels; a name may coincide with a real company |
| Screenshots and test evidence | In ignored folders; synthetic data only; the action screenshots show the throw-away `test-operator` | None |
| Debug configuration | `.claude/launch.json` is **tracked** (not ignored, as previously stated here). It holds only the dev-server launch commands and port 3000, no secret or path | Keep or remove from a public copy; harmless either way |
| Environment example | `.env.example` holds names and placeholders only | None |

No visibility change, package publication or history rewrite was made.

## 8. UI and UX audit

Reviewed in the browser on the demo workspace (read-only: no sign-in, nothing saved) at 1366 × 768
and 375 × 812, plus the e2e screenshots for the operator-only screens.

| Area | Finding | Action |
|---|---|---|
| Command Centre | Clear KPIs with reporting coverage and stale-data share; prioritised queue with evidence. Two copy defects (field name, raw unit strings) | Fixed (section 2) |
| Project overview, performance, quotas, vendors, quality | Consistent cards, explainable forecast, status as icon and label | No change |
| Recovery simulator | Shows every item the brief lists: current valid delivery, target, baseline, confirmed and conditional capacity, remaining shortfall (confirmed and conditional), hard quota coverage, incremental cost, budget ("unknown, not unlimited"), deadline, external approvals. Uncertainties and assumptions were collapsed; the vendor-distinctness assumption was not stated | Fixed (section 2) |
| AI Copilot | Mode banner, scope, question, live progress from real tool records, assessment, findings with evidence chips and basis, option cards with conditions and approvals, next steps, material uncertainties, drafts, proposals, tool activity, collapsible evidence explorer. Summary used raw codes | Summary fixed (section 2) |
| Action review and tracking | Exact canonical proposal, unchanged deadline, pending external decisions, operator approval, revision, history, audit event | No change |
| Responsive | No horizontal overflow on 16 pages at 375 px | No change |
| Keyboard | Skip link; visible 2 px focus outline (`:focus-visible`), checked with real Tab presses | No change |
| Development server badge | The Next.js dev indicator overlaps the sidebar footer under `npm run dev` | Not changed (development only); see DEMO_SCRIPT.md |

Not changed deliberately: option-card rationale and proposal descriptions still carry codes such as
`FEASIBLE_IF_APPROVED` (the proposal text is hashed into the approval and validated; the plain-language
label is beside it); the 15 other pages' layout.

## 9. Rehearsal and verification

Unified verification on this machine, 4 December 2026 (local results, not CI). Two complete runs
were made after the functional changes; both are reported.

| Run | Result | Detail |
|---|---|---|
| 1 | **VERIFY FAILED, exit code 1** | Lint, type-check, unit (1,220), build, all three integration phases (125) and the secret scan passed. Playwright read-only phase: 95 passed, **1 failed**: `copilot.spec.ts` "proposed actions need a signed-in operator…". The investigation in that test got `GATEWAY_UNAVAILABLE`: the copilot's MCP session to the test Gateway could not be opened once, while every other copilot test in the run connected. The writes and persistence phases were therefore skipped. Not caused by a Phase 4 change (the MCP connection and the Gateway were not modified); the cause could not be determined because the connect error was not logged, and **it is not resolved**: it did not recur in run 2, which proves nothing about its cause. Evidence kept on this machine (git-ignored, not committed): `logs/verify-phase4-run1.log`, `logs/evidence/phase4-run1-failure/` (the page snapshot and screenshot of the failed test) |
| — | Change between the runs | `web/lib/copilot/mcp.ts` now logs `[copilot] MCP connect failed (<error class>, code <code>)` (no message text). No test was changed, skipped or retried |
| 2 (run of record) | **VERIFY PASSED, exit code 0** (the script's own code, recorded as `VERIFY_EXIT=0` in `logs/verify-phase4.log`) | Every phase ran; no skips, retries 0; the MCP connect failure did not recur |

Run of record:

| Step | Result |
|---|---|
| Lint, type-check, production build | Passed |
| Unit tests | **1,220 passed** in 26 files (Phase 3: 1,214; +4 live-provider transport tests, +2 recovery assumption tests) |
| Integration, real test Gateway | **125 passed**: read-only 72, writes 46 (recovery actions 10 + ingestion 36), persistence 7 (unchanged) |
| Playwright (Microsoft Edge) | **122 passed**: read-only 96, writes 23 (demo rehearsal 1 + recovery actions 9 + ingestion 13), persistence 3 (Phase 3: 121) |
| Total | **1,467 passed** (Phase 3: 1,460) |
| Deterministic copilot evaluation | 28 cases, all checks passing (part of the unit tests) |
| Secret scan | Passed (213 trackable files; production bundle and evidence) |
| `npm audit`, `npm audit --omit=dev` | 0 vulnerabilities each |
| `git diff --check` | Clean |
| Demo workspace | Unchanged: the runners' fingerprint check, and the same SHA-256 before the demo Gateway restart and after both runs |
| Paid model calls | None |

**Rehearsal.** `tests/e2e/demo-rehearsal.spec.ts` passed in run 2 (7.3 s): Command Centre with QP-2602
first and critical; the forecast equal to the backend's; the copilot in mock mode with 10 real native
MCP calls and the plain-language summary; two conditions on the extension card; uncertainties shown;
the two-vendor assumption on the simulator; the extension `FEASIBLE_IF_APPROVED` with the budget
"unknown, not unlimited"; sign-in, review of the deadline-extension proposal at the current revision;
reject; store and project unchanged; no action recorded. Recording itself is rehearsed by
`copilot-actions.spec.ts` in the same phase. Screenshots: `test-results/screenshots/demo-01-command-centre.png`
to `demo-08-actions-empty.png`, plus `phase3-action-review.png` and `phase3-action-recorded.png`.

**Manual checks in the browser** (demo workspace, read-only): all modules at 1366 × 768; 16 pages at
375 px; keyboard focus; the production start (`npm run start`) connected to the demo Gateway in mock
mode. The Gateway-unavailable state is covered by `gateway-down.spec.ts` (passed).

## 10. Limitations and next steps

Carried forward and still true: live-model execution and schema compatibility unverified; the 28
deterministic evaluation cases do not establish language-model reasoning quality; unrestricted
model-written prose cannot be fully validated for meaning; the `tar` override is temporary; a backup
restore needs `store:rotate-generation`; Phase 1 operations keep their earlier approval binding;
investigations live in web-server memory; external decisions against recorded actions are not
supported; local-MVP, privacy and network-isolation limits remain (no second-device probe); offline
Gateway startup is unverified (section 4); the cause of the one MCP connection failure in verification
run 1 is unknown and unresolved (section 9); operator sign-in under the production-style start is
unexercised. Not production-ready, not offline-capable, not live-model validated.

Next steps before the hackathon, in order: review this branch; decide on the live smoke test
(section 3.5); run the evening-before preflight (section 5); decide whether recording an action in the
demo workspace is allowed during the demonstration (DEMO_SCRIPT.md, scene 6); confirm the submission
requirements with the organisers (HACKATHON_SUBMISSION.md).
