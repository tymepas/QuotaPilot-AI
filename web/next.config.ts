import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The generated Graft client and its Hypertube runtime are loaded by Node at run time,
  // never bundled: they use top-level await, the "ws" package and dynamic requires.
  // The OpenAI Agents SDK (and the OpenAI and MCP clients it loads) runs on the server only
  // and is loaded by Node as well: it is never part of a browser bundle.
  serverExternalPackages: ["@graft/npm-quotapilot-fieldwork", "hypertube-nodejs-sdk", "@openai/agents", "@openai/agents-core", "@openai/agents-openai", "@openai/agents-realtime", "openai"],
  poweredByHeader: false,
  // npm workspace: dependencies are hoisted to the repository root.
  outputFileTracingRoot: path.join(__dirname, ".."),
  turbopack: { root: path.join(__dirname, "..") },
};

export default nextConfig;
