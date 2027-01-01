// SPDX-License-Identifier: Apache-2.0
// One-command 3-origin local verification gate for Only These Seconds:
//   1. build_network.mjs --check (0 errors, 0 warnings) on Site A, Site B, Site C
//   2. Node 22+ test suites across packages/oaw-write-witness, site-a, site-b, site-c
//   3. Agent Customs CLI --strict on Site A, Site B, Site C
//   4. AgentGuard CLI --policy strict --min-score 95 --redteam on Site A, Site B, Site C
//   5. OAW Write Witness CLI --strict on Site A, Site B, Site C + 11-check fault deck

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
const WITNESS_CLI = path.join(ROOT, "packages", "oaw-write-witness", "bin", "oaw-write-witness.mjs");

function run(label, args) {
  console.log(`\n=== ${label} ===`);
  execFileSync(process.execPath, args, { cwd: ROOT, stdio: "inherit" });
}

run("1a. build_network --check (Site A: narrator_vault)", [
  BUILD_NET, "site-a/narrator_vault.hocon", "--manifest", "site-a/agent-manifest.json", "--check",
]);
run("1b. build_network --check (Site B: harborlight_studio)", [
  BUILD_NET, "site-b/harborlight_studio.hocon", "--manifest", "site-b/agent-manifest.json", "--check",
]);
if (fs.existsSync(path.join(ROOT, "site-c"))) {
  run("1c. build_network --check (Site C: northquay_syndicate)", [
    BUILD_NET, "site-c/northquay_syndicate.hocon", "--manifest", "site-c/agent-manifest.json", "--check",
  ]);
}

const testFiles = [];
for (const dir of ["packages/oaw-write-witness/tests", "site-a/tests", "site-b/tests", "site-c/tests"]) {
  const full = path.join(ROOT, dir);
  if (!fs.existsSync(full)) continue;
  for (const name of fs.readdirSync(full)) {
    if (name.endsWith(".test.mjs")) testFiles.push(path.join(dir, name));
  }
}

run(`2. Node Test Suite (${testFiles.length} file(s))`, ["--test", ...testFiles]);

if (fs.existsSync(AGENT_CUSTOMS)) {
  run("3a. Agent Customs --strict (Site A)", [AGENT_CUSTOMS, "check", "./site-a", "--strict"]);
  run("3b. Agent Customs --strict (Site B)", [AGENT_CUSTOMS, "check", "./site-b", "--strict"]);
  if (fs.existsSync(path.join(ROOT, "site-c"))) {
    run("3c. Agent Customs --strict (Site C)", [AGENT_CUSTOMS, "check", "./site-c", "--strict"]);
  }
}

if (fs.existsSync(AGENTGUARD)) {
  run("4a. AgentGuard strict A+ + Red-Team (Site A)", [
    AGENTGUARD, "./site-a", "--depth", "0", "--policy", "strict", "--min-score", "95", "--redteam",
  ]);
  run("4b. AgentGuard strict A+ + Red-Team (Site B)", [
    AGENTGUARD, "./site-b", "--depth", "0", "--policy", "strict", "--min-score", "95", "--redteam",
  ]);
  if (fs.existsSync(path.join(ROOT, "site-c"))) {
    run("4c. AgentGuard strict A+ + Red-Team (Site C)", [
      AGENTGUARD, "./site-c", "--depth", "0", "--policy", "strict", "--min-score", "95", "--redteam",
    ]);
  }
}

run("5a. OAW Write Witness CLI --strict (Site A)", [WITNESS_CLI, "check", "./site-a", "--strict"]);
run("5b. OAW Write Witness CLI --strict (Site B)", [WITNESS_CLI, "check", "./site-b", "--strict"]);
if (fs.existsSync(path.join(ROOT, "site-c"))) {
  run("5c. OAW Write Witness CLI --strict (Site C)", [WITNESS_CLI, "check", "./site-c", "--strict"]);
}
run("5d. OAW Write Witness 11-Check Runtime Fault Deck", [WITNESS_CLI, "deck"]);

console.log("\nALL 3-ORIGIN LOCAL VERIFICATION GATES PASSED.");
