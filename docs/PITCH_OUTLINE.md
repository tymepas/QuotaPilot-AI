# Pitch outline (six slides)

For a short pitch at the *Build Without APIs* AI Hackathon. Emphasise the problem and the product.
Test counts are supporting technical evidence only: they say the software behaves as specified, not
that it saves time, improves accuracy, or that a language model reasons well. No market size,
adoption, savings or revenue figures are claimed, because none has been measured.

## 1. QuotaPilot AI

**On the slide:** "QuotaPilot AI: the fieldwork operations copilot for market research."
"Which surveys are at risk, why, and what recovery the evidence supports." Product screenshot: the
Command Centre (`test-results/screenshots/demo-01-command-centre.png`).

**Speaking notes:** "QuotaPilot sits on top of the survey platforms teams already use. It doesn't
build or launch surveys; it watches fieldwork in progress and helps the project manager decide what
to do about it."

## 2. The fieldwork problem

**On the slide:** Many projects at once · data from platforms, spreadsheets and vendors · deadlines
in days · recovery options with hidden traps (capacity already in the baseline, overlapping quotas,
unknown budgets, projections read as promises).

**Speaking notes:** "The hard part isn't collecting numbers; it's judging them. Is this project
really at risk? Is that vendor capacity real and additional? Does an extension actually close the
gap, and who has to approve it? Today that's done by hand under time pressure."

## 3. The operational solution

**On the slide:** Monitor → Analyse → Anticipate → Recover → Decide. Deterministic engine for every
number · recovery simulator with costs, conditions and approvals · AI copilot that cites its evidence
· human approval for every operational decision.

**Speaking notes:** "The engine calculates; the AI interprets; the human decides. Unknown stays
unknown, never zero. A projection is labelled as an estimate. Every simulated scenario shows what's
confirmed, what's conditional and what it needs."

## 4. Workflow and demonstration

**On the slide:** the six demo scenes (DEMO_SCRIPT.md) as a strip of screenshots: portfolio,
project, copilot, simulation, review, audit.

**Speaking notes:** Run the live demonstration here (3 minutes, or the 90-second version). State the
mode on screen: mock mode calls no language model, but the tool calls through GraftCode's MCP are
real. If live mode was approved and validated, say which model.

## 5. GraftCode and AI architecture

**On the slide:**

```
Dashboard  → generated Graft client ┐
                                     ├→ GraftCode Gateway → two backend classes → deterministic engine
AI agent   → native MCP (10 of 32, read-only) ┘
Approval   → signed grant + backend check → action record + audit event
```

**Speaking notes:** "We wrote two plain classes. GraftCode turned them into a typed client for the
dashboard and into MCP tools for the AI, so there's no hand-written REST layer between them. The AI
gets ten read-only tools, checked three times, and its answer is validated against the evidence of
its own tool calls. Changes need a signed-in operator and a backend check under lock. To be precise:
the live AI mode does call OpenAI's API; the point is that our business functions are exposed
through GraftCode, not that nothing uses an API."

## 6. Value, status and roadmap

**On the slide:** Value: faster, evidence-backed fieldwork decisions with conditions and approvals
made explicit (a design goal, not a measured result) · Status: working local MVP, synthetic data,
Phases 0 to 3 merged; AI verified in mock mode; live model not yet validated · Roadmap: read-only
connectors to survey and sample platforms, multi-user roles, recording client and vendor decisions,
validated live-model evaluation.

**Speaking notes:** "Today it's a local, single-user MVP on synthetic data, verified end to end by
automated tests on this machine, with a real GraftCode integration. What's next is connecting real
platforms and validating the live model before anyone relies on it." Supporting evidence, if asked:
the local unified verification counts in DEVELOPMENT_PROGRESS.md.
