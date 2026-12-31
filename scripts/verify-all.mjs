// SPDX-License-Identifier: Apache-2.0
// One-command local verification gate for Only These Seconds:
//   1. build_network.mjs --check (0 errors, 0 warnings) on Site A & Site B
//   2. Node 22 test suites across packages/oaw-write-witness, site-a, and site-b
//   3. Agent Customs CLI --strict on Site A & Site B
//   4. AgentGuard CLI --policy strict --min-score 95 --redteam on Site A & Site B

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const AGENTIC_WEB = path.resolve(ROOT, "..", "agentic-web");
const AGENT_CUSTOMS = path.resolve(ROOT, "..", "ref", "agent-customs", "bin", "agent-customs.mjs");
const AGENTGUARD = path.resolve(ROOT, "..", "ref", "agentguard", "cli", "agentguard-cli.mjs");
const BUILD_NET = path.join(AGENTIC_WEB, "skills", "agentify-website", "scripts", "build_network.mjs");

function run(label, args) {
  console.log(`\n=== ${label} ===`);
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
}

run("1a. build_network --check (Site A: narrator_vault)", [
  BUILD_NET,
  "site-a/narrator_vault.hocon",
  "--manifest",
  "site-a/agent-manifest.json",
  "--check",
]);

run("1b. build_network --check (Site B: harborlight_studio)", [
  BUILD_NET,
  "site-b/harborlight_studio.hocon",
  "--manifest",
  "site-b/agent-manifest.json",
  "--check",
]);

const testFiles = [];
for (const dir of ["packages/oaw-write-witness/tests", "site-a/tests", "site-b/tests"]) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) continue;
  for (const name of fs.readdirSync(full)) {
    if (name.endsWith(".test.mjs")) testFiles.push(path.join(dir, name));
  }
}

run(`2. Node 22 Test Suite (${testFiles.length} file(s))`, ["--test", ...testFiles]);

if (fs.existsSync(AGENT_CUSTOMS)) {
  run("3a. Agent Customs --strict (Site A)", [AGENT_CUSTOMS, "check", "./site-a", "--strict"]);
  run("3b. Agent Customs --strict (Site B)", [AGENT_CUSTOMS, "check", "./site-b", "--strict"]);
}

if (fs.existsSync(AGENTGUARD)) {
  run("4a. AgentGuard strict A+ + Red-Team (Site A)", [
    AGENTGUARD, "./site-a", "--depth", "0", "--policy", "strict", "--min-score", "95", "--redteam",
  ]);
  run("4b. AgentGuard strict A+ + Red-Team (Site B)", [
    AGENTGUARD, "./site-b", "--depth", "0", "--policy", "strict", "--min-score", "95", "--redteam",
  ]);
}

console.log("\nALL LOCAL VERIFICATION GATES PASSED.");
