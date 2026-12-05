# Demonstration script

For the *Build Without APIs* AI Hackathon, 5 December 2026. Run the preflight in
[HACKATHON_READINESS.md](HACKATHON_READINESS.md), section 5, first.

**Figures.** Read them from the screen. The demo workspace tells the synthetic story as of the
**demo reference time, 5 December 2026 05:00 UTC** (10:30 in India), shown on screen as "Demo
reference time: 5 Dec 2026, 05:00 UTC". Every figure below (counts, pace, shortfalls, costs,
outcomes) is the same as on the test fixture, whose reference time is 3 December 2026 09:00 UTC;
only calendar dates move, by 44 hours. The Playwright rehearsal (`tests/e2e/demo-rehearsal.spec.ts`)
compares the same figures with the backend on the fixture, so its screenshots show 3 December dates.
This needs the demo workspace refreshed to the demo seed (HACKATHON_READINESS.md, section 5); until
then the workspace shows 3 December dates with the same figures. If the workspace has changed, the
screen is right and this page is not.

**Mode.** The copilot runs in **mock mode** unless live mode has been separately approved and
validated. Mock mode calls no language model: a deterministic planner calls the real fieldwork tools
over GraftCode's native MCP. Say so whenever the copilot is on screen. Never call mock output AI
reasoning.

**Access code.** Sign in off camera, or with the screen share paused. Never type it on a recorded
screen.

**What the demo must never claim:** that the product creates or launches surveys, deploys sample,
sends e-mail, contacts vendors, extends a deadline, approves spend, or that the projection is a
forecast or a guarantee; savings or accuracy figures; that the whole application makes no API
calls (live mode uses OpenAI's API; the point is that the business functions are exposed through
GraftCode-generated clients and native MCP, not hand-built REST endpoints).

## Primary demonstration (3 minutes)

| Time | Scene and navigation | Expected screen | Narration (suggested) |
|---|---|---|---|
| 0:00–0:20 | **Opening.** Command Centre (`/`) on screen | Header: "Gateway connected · Graft + MCP (32 tools)", "Demo workspace", "Synthetic demonstration data" | "A fieldwork project manager runs many surveys at once, across survey platforms, spreadsheets and vendor e-mails. The hard part is not collecting numbers: it's knowing which project is at risk, why, and which recovery options the evidence actually supports. QuotaPilot is a copilot for that, on top of the survey platforms you already use. Everything here is synthetic." |
| 0:20–0:45 | **1. Portfolio.** Stay on `/`; point at the KPI row, then the first item of *Operational attention* | 7 active projects, 3,025 of 5,300 net valid, 4 need attention; first item **Critical · EV Purchase Intent Study · QP-2602 · "Deadline in 2.33 days with projected shortfall"** with its evidence line | "Every number is calculated by one deterministic backend. Stale data is called out, never counted as zero. The queue is rule-based, not AI. QP-2602 is the most urgent." |
| 0:45–1:05 | **2. Project.** Click *Investigate* on QP-2602 → *Overview* (`/projects/QP-2602`) | *Explainable delivery forecast*: 475 of 800 net valid; observed 40.3/day against 139.3/day required; baseline projection 569, shortfall 231; the five-step "How it is calculated" | "475 of 800 with two and a third days left. At the observed pace we project 569, 231 short. That's an illustrative constant-pace estimate, and the calculation is shown line by line." |
| 1:05–1:50 | **3. AI Copilot.** Click *Investigate with the copilot* → choose the guided question **"Can this project recover without extending the deadline?"** → *Run investigation* | Badge "Mock mode"; live progress lines such as "Retrieved project performance · getProjectPerformance", then "Simulated a recovery scenario (read-only)"; banner "Real native MCP tool calls: 10"; summary: "No simulated scenario without a hypothetical change … closes the gap … 'Hypothetical 3-day deadline extension' is feasible only if approved (FEASIBLE_IF_APPROVED): it needs client approval and budget confirmation, which have not been given." | "The copilot only gets ten read-only tools out of thirty-two, called through GraftCode's native MCP endpoint; each line here is a real tool call the application recorded. It's in mock mode: no language model runs, a deterministic planner calls the same tools. The answer is no: confirmed capacity still leaves it short; only a hypothetical extension closes the gap, and that needs client approval and budget confirmation." Scroll to *Findings*: point at one evidence chip. |
| 1:50–2:20 | **4. Recovery simulation.** Scroll to *Recovery options*, then click *Open the recovery simulator for this project*, then *Load into the simulator* on **Hypothetical 3-day deadline extension** | Result "Feasible only with client approval and budget confirmation"; baseline at deadline 690; confirmed additional +120; *Total sample shortfall* 0 and *Mandatory quota gaps* "No mandatory quota cells tracked"; total still short, confirmed only, 0; incremental cost EUR 492.00; budget "Budget not given: unknown, not unlimited"; deadline 10 Dec 2026, 13:00 UTC (hypothetical); approvals *commercial* and *client*; *Uncertainties* and *Assumptions this result rests on* visible | "The deterministic engine evaluates the scenario; the AI only interprets it. Normal delivery isn't double-counted, overdue commitments aren't counted, an unknown budget is unknown rather than unlimited, and the extension is hypothetical until the client agrees." Optional (10 s): back, load *Lowest known incremental cost* and point at the assumption that two vendors' completes are distinct respondents. |
| 2:20–2:45 | **5. Human approval.** Back to the investigation; sign in (off camera); on **Request deadline extension** click *Review* | Panel "Review: this is exactly what would be recorded": internal task, project, 72 hours, "Project deadline (unchanged by this record) 7 Dec 2026, 13:00 UTC", "Checked against store revision 0; scenario simulated again", external decisions *client · pending*, *commercial · pending* | "The copilot proposes; only a signed-in operator decides. This records an internal follow-up, nothing more: it doesn't move the deadline, approve spend, create a vendor commitment or send anything. The backend re-checks the exact proposal, operator, revision and expiry under its own lock, through the generated Graft client." Then **scene 6**. |
| 2:45–3:00 | **6. Decision and audit.** *Default*: click **Reject: record nothing** ("Nothing was recorded and no data was changed"). *Only if the product owner has approved recording in the demo workspace*: **Confirm and record internal action**, then open it (`/actions/RA-0001`) | Reject: message, nothing saved. Confirm: "Internal action RA-0001 recorded", detail page with *Required external decisions* (both pending), *Operator approval*, *Project today: deadline 7 Dec 2026, 13:00 UTC*, *Audit history* #1 | "Deterministic numbers, an AI that can only read and must cite its evidence, and humans who make every operational decision. GraftCode is what lets one backend class serve the dashboard through a generated client and the AI through native MCP, without our writing a REST API." |

Recording an action **changes the demo workspace** (revision 0 → 1, one action, one audit event).
**Not decided yet**: whether to record one during the hackathon is a separate decision of the product
owner, and no action has been recorded in the demo workspace. Do it only with that approval; restoring the seed afterwards needs
`npm run demo:reset -- --confirm`, which also needs approval. Without approval, show the screenshot
`test-results/screenshots/phase3-action-recorded.png` (isolated test store) and say where it comes from.

### Optional: quota recovery and risk explanation (30 seconds)

On QP-2604 (*Snack Brand Health Monitor*), click **Why?** next to the *Watch* badge: the overall
level is Watch (the 55+ cell is 28.1 points behind overall progress, threshold 20), while the
mandatory 55+ cell on its own is **Critical, projected 49 short**. On its *Recovery* tab the baseline
card shows *Total sample shortfall 0*, *Mandatory quota gaps: 55+ (Age band): 49 short* and "Total
sample is covered, but mandatory quota recovery is still required"; the lowest known cost option
costs INR 6,860.00 and is "not proven to be the cheapest possible plan".

## Short version (90 seconds)

1. **(0:00–0:15)** Command Centre: "Which of my projects is at risk, and why? QP-2602 is critical: 2.33 days left, 231 short at the current pace."
2. **(0:15–0:45)** Copilot on QP-2602, "Can this project recover without extending the deadline?": real native MCP tool calls; mock mode stated; the answer and its conditions.
3. **(0:45–1:10)** Recovery option card for the extension: shortfall 0, EUR 492, budget unknown, client and commercial approvals pending; "the engine calculates, the AI interprets".
4. **(1:10–1:30)** Review the proposed internal action; point at "deadline unchanged" and "pending"; reject. Close on GraftCode: one backend, a generated client for the app, native MCP for the AI, no hand-written REST.

## Contingencies

| Problem | What to do |
|---|---|
| Header says the Gateway is unavailable | Startup contacts GraftCode and an offline start is unverified (HACKATHON_READINESS.md section 4). Connect to the **mobile hotspot** and run `npm run gateway:start`. If that fails, play the **recorded demonstration** or present from `test-results/screenshots/demo-*.png`, and say which it is |
| Venue network unreliable | Prefer the mobile hotspot for the whole session; the running Gateway and mock mode need no internet once started (observed, not proven) |
| Investigation is slow or fails | Mock mode needs only the local Gateway; reload and run again. If it fails twice, use the screenshots |
| "Fieldwork backend is not reachable" on an investigation while the header says connected | Seen once in automated testing under parallel load: one MCP session could not be opened. Run the investigation again; the dashboard logs `[copilot] MCP connect failed (…)` for diagnosis |
| Proposal cannot be reviewed ("investigation not found") | The web server was restarted (investigations are kept in memory). Run the investigation again |
| Review refused as stale | Something was saved since the investigation. Run it again |
| Live mode approved but the provider fails or is slow | Stop, switch to mock (`AI_MODE=mock`, restart the dashboard) and say so; the badge will read "Mock mode". Never present mock output as live |
| Projector resolution | Browser zoom 110–125%. The layout has no horizontal overflow down to phone width |
| `npm run dev` badge in the corner | The Next.js development indicator; it does not affect the demo. To avoid it, with the Gateway already running: `npm run build`, then `npm run start` (checked on 4 December against the demo Gateway: connected, 32 tools, demo workspace, mock mode, no badge; operator sign-in under this start was not exercised, so sign in once during the preflight) |

## Rehearsal evidence

`tests/e2e/demo-rehearsal.spec.ts` walks scenes 1 to 5 and rejects the proposal, on an isolated test
store reset to the seed, comparing the forecast, the summary, the conditions, the simulation and the
review with the backend. Screenshots: `test-results/screenshots/demo-01-command-centre.png` …
`demo-08-actions-empty.png`; the confirmed action: `phase3-action-recorded.png`.
