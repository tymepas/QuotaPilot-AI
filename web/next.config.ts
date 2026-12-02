import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The generated Graft client and its Hypertube runtime are loaded by Node at run time,
  // never bundled: they use top-level await, the "ws" package and dynamic requires.
  serverExternalPackages: ["@graft/npm-quotapilot-fieldwork", "hypertube-nodejs-sdk"],
  poweredByHeader: false,
  // npm workspace: dependencies are hoisted to the repository root.
  outputFileTracingRoot: path.join(__dirname, ".."),
  turbopack: { root: path.join(__dirname, "..") },
};

export default nextConfig;
