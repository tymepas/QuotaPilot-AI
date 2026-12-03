// Run as a child process with NODE_ENV=production (see tests/unit/copilot-boundary.test.ts).
//
// The Agents SDK enables tracing by default in a server runtime and switches it off by itself
// when NODE_ENV is "test", so a test run in the test environment cannot show that the
// APPLICATION disables tracing. This probe runs outside the test environment.
//
// The default exporter (which would send traces to OpenAI) is replaced with a counting
// processor before anything runs, so no trace can leave this process in any case. No model
// is called: the "model" is an object that returns a fixed answer.
//
// Prints one JSON line: how many trace and span events each configuration produced.

import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const sdk = createRequire(path.join(here, "..", "..", "web", "package.json"))("@openai/agents");

let events = 0;
const count = async () => { events += 1; };
sdk.setTraceProcessors([{ onTraceStart: count, onTraceEnd: count, onSpanStart: count, onSpanEnd: count, shutdown: async () => {}, forceFlush: async () => {} }]);

const model = {
  async getResponse() {
    return { usage: new sdk.Usage(), output: [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "ok" }] }] };
  },
  async *getStreamedResponse() { throw new Error("not used"); },
};
const agent = () => new sdk.Agent({ name: "probe", instructions: "probe", model });

async function measure(globalDisabled, runnerConfig) {
  sdk.setTracingDisabled(globalDisabled);
  events = 0;
  await new sdk.Runner(runnerConfig).run(agent(), "probe");
  // Span and trace callbacks are awaited by the SDK; give any stragglers a turn of the event loop.
  await new Promise((resolve) => setImmediate(resolve));
  return events;
}

(async () => {
  const result = {
    nodeEnv: process.env.NODE_ENV ?? null,
    // The SDK's default: tracing on. This is what the application must not leave in place.
    sdkDefault: await measure(false, {}),
    // Each of the application's two switches on its own, then both, as web/lib/copilot/engine.ts sets them.
    globalSwitchOnly: await measure(true, {}),
    runnerSwitchOnly: await measure(false, { tracingDisabled: true, traceIncludeSensitiveData: false }),
    applicationSettings: await measure(true, { tracingDisabled: true, traceIncludeSensitiveData: false, workflowName: "quotapilot-investigation" }),
  };
  process.stdout.write(`${JSON.stringify(result)}\n`);
})().catch((err) => { process.stderr.write(`${err && err.message}\n`); process.exit(1); });
