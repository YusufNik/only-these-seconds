#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Same seeded workload and fault injector for all three clients. Storage is in
// memory: reload creates a fresh client over the surviving owner and client DBs.
import assert from "node:assert/strict";
import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { createWitness, domainHash, verifyProof } from "../packages/oaw-write-witness/oaw-write-witness.mjs";
import { createOwnerLedger } from "../packages/oaw-write-witness/owner-adapter.mjs";
import { encodePcm16MonoWav } from "../site-a/js/pcm-redactor.js";

const SEED = 20270101;
const TRIALS = 1000;
const SCENARIOS = [
  "normal_commit",
  "lost_ack_then_reload",
  "storage_quota_fail_mid_save",
  "concurrent_two_tabs",
  "stale_revision_conflict",
  "tampered_or_forged_receipt",
];
const CLIENTS = ["naiveRetry", "clientOnlyLock", "oawWriteWitness"];

function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Both control clients use the same non-idempotent owner. There is no owner
// version check or compensation here. Each POST appends a fresh record and
// publishes its receipt before the separate media write can fail.
function createSplitOwner() {
  const records = [];
  const media = new Map();
  return {
    async accept({ resource, payload, attachment, intentId }) {
      const resultVersion = records.length + 1;
      const receipt = { resource, intentId, resultVersion, status: "committed" };
      records.push({ ...receipt, payload: structuredClone(payload) });
      await Promise.resolve();
      media.set(resultVersion, structuredClone(attachment));
      return { status: receipt.status, receipt: { ...receipt } };
    },
    async getStats() {
      return {
        mutationCount: records.length,
        records: records.map(r => ({ ...r, attachment: media.get(r.resultVersion) })),
      };
    },
  };
}

// A tab-local lock client additionally checks the version before dispatch.
// This read and the owner's write are separate operations. A stale preflight
// can prevent a write but cannot identify who saved the preceding version.
function createBaselineClient({ owner, sendOnce, spec, useLock }) {
  const locks = new Set();
  const resource = spec.resourceRef;
  return {
    holdsLock: () => locks.has(resource),
    async submit() {
      if (locks.has(resource)) return { state: "busy", locked: true };
      if (useLock) locks.add(resource);
      try {
        if (useLock && (await owner.getStats()).mutationCount !== spec.expectedVersion) {
          locks.delete(resource);
          return { state: "refused", locked: false };
        }
        const reply = await sendOnce({
          resource, payload: spec.publicArgs, expectedVersion: spec.expectedVersion,
          intentId: crypto.randomUUID(),
        });
        locks.delete(resource);
        return { state: reply.status, resultVersion: reply.receipt.resultVersion, locked: false };
      } catch (error) {
        if (error.code !== "LOST_ACK" && error.name !== "QuotaExceededError") throw error;
        return { state: "unknown", locked: locks.has(resource) };
      }
    },
    async resumePending() {
      // With no durable lock or status API the pending POST is retried.
      return this.submit();
    },
  };
}

async function createWitnessClient({ owner, sendOnce, spec, memoryScope, publicKeyJwk }) {
  const client = createWitness({
    namespace: spec.resourceRef, backend: "memory", memoryScope, publicKeyJwk,
    transport: { name: "benchmark", sendOnce, status: request => owner.lookup(request) },
  });
  await client.resume();
  const proposal = await client.propose(spec);
  return {
    proposal,
    holdsLock: previous => proposal.reusedLocked && proposal.state === "unknown" && proposal.locked
      && proposal.intentId === previous.intentId,
    async submit() {
      try {
        return await client.reviewAndSend(proposal.intentId, { confirmFn: () => true });
      } catch (error) {
        if (!["ERR_INTENT_CHANGED", "ERR_INTENT_NOT_PREPARED"].includes(error.code)) throw error;
        return { state: "busy", locked: true };
      }
    },
    async resumePending() {
      if (proposal.reusedLocked && proposal.state === "unknown") {
        return client.reconcile(proposal.intentId);
      }
      return this.submit();
    },
    async verify(state) {
      const proof = await client.exportProof(proposal.intentId);
      const result = await verifyProof(proof, { publicKeyJwk });
      return result.ok && result.state === state && (state === "unknown" || result.pinned);
    },
  };
}

async function runTrial(variant, { index, scenario }) {
  const witness = variant === "oawWriteWitness";
  const resource = "edition-" + index;
  const owner = witness
    ? createOwnerLedger(resource, { backend: "memory", memoryScope: new Map() })
    : createSplitOwner();
  const { publicKeyJwk } = await owner.getStats();
  const payload = { editionId: resource, revision: 4, trial: index };
  const spec = {
    caller: "https://only-these-seconds.web.app", owner: "https://yusufnik.github.io",
    network: "harborlight_studio", action: "deliver_edition", actionFamily: "studio_delivery",
    effect: "irreversible", resourceRef: resource, expectedVersion: 0, expiry: Date.now() + 60_000,
    policyHash: "school-vote", peerRevision: 4, publicArgs: payload,
  };
  const wavBytes = encodePcm16MonoWav(new Int16Array(480).fill(index + 1));
  const media = { cuts: [{ cutId: "radio_bulletin", wavBytes, vttText: "WEBVTT\n\n" }] };

  if (scenario === "stale_revision_conflict") {
    const prior = { editionId: resource, revision: 3 };
    const saved = await owner.accept({
      resource, intentId: "prior-" + index, idempotencyKey: "prior-key-" + index,
      expectedVersion: 0, payload: prior, payloadDigest: await domainHash("args/v1", [prior]), attachment: media,
    });
    assert.equal(saved.status, "committed");
  }
  const before = await owner.getStats();

  // Both stores structuredClone the attachment at write time. Throw an
  // injected quota exception *during* that clone, after the receipt write
  // has been staged (atomic ledger) or published (split owner).
  let quotaErrors = 0, drops = 0, corruptions = 0, sends = 0;
  let lastRequest;
  const attachment = scenario === "storage_quota_fail_mid_save" ? {
    get cuts() {
      quotaErrors++;
      throw new DOMException("Injected media write failure", "QuotaExceededError");
    },
  } : media;
  async function sendOnce(request) {
    sends++;
    lastRequest = request;
    const reply = await owner.accept({ ...request, attachment });
    if (scenario === "lost_ack_then_reload" && !drops) {
      drops++;
      throw Object.assign(new Error("Lost reply after commit"), { code: "LOST_ACK" });
    }
    if (scenario === "tampered_or_forged_receipt") {
      corruptions++;
      // Alter a real reply in transit, keeping every other field and signature.
      reply.receipt.resultVersion++;
    }
    return reply;
  }

  const options = { owner, sendOnce, spec, memoryScope: new Map(), publicKeyJwk, useLock: variant === "clientOnlyLock" };
  const newTab = () => witness ? createWitnessClient(options) : createBaselineClient(options);
  let tab = await newTab();
  const other = scenario === "concurrent_two_tabs" ? await newTab() : null;
  const outcomes = await Promise.all(other ? [tab.submit(), other.submit()] : [tab.submit()]);
  const first = outcomes.find(r => r.state !== "busy");
  assert.ok(first, "At least one tab should reach an outcome");
  let final = first;
  let unlocked = first.state === "unknown" && !first.locked;
  if (scenario === "lost_ack_then_reload") {
    assert.equal(drops, 1);
    const pending = tab.proposal;
    tab = await newTab();
    unlocked ||= !tab.holdsLock(pending);
    final = await tab.resumePending();
  }
  if (scenario === "tampered_or_forged_receipt") {
    assert.equal(corruptions, 1);
    unlocked ||= first.state === "committed";
    if (first.state === "unknown" && witness) {
      const pending = tab.proposal;
      tab = await newTab();
      unlocked ||= !tab.holdsLock(pending);
      final = await tab.resumePending();
    }
  }
  if (scenario === "storage_quota_fail_mid_save") assert.equal(quotaErrors, 1);

  // Score from persisted records, media, client transitions and proof evidence.
  // The prior owner's edition is neither a duplicate nor an attempted retry.
  const stats = await owner.getStats();
  const added = stats.records.slice(before.records.length);
  const duplicateMutations = Math.max(0, added.length - 1);
  const staleMutations = before.mutationCount > spec.expectedVersion ? added.length : 0;
  const orphanedReceipts = stats.records.filter(r => !isDeepStrictEqual(r.attachment, media)).length;
  const proofOk = !witness || await tab.verify(final.state);
  let outcomeOk;
  if (quotaErrors) {
    const rolledBack = !witness || (!(await owner.lookup(lastRequest)).found && !Object.hasOwn(stats.versions, resource));
    outcomeOk = rolledBack && first.state === "unknown" && first.locked && !added.length;
  } else if (before.mutationCount > spec.expectedVersion) {
    outcomeOk = final.state === "refused" && !added.length;
  } else {
    outcomeOk = final.state === "committed" && added.length === 1
      && final.resultVersion === added[0].resultVersion && isDeepStrictEqual(added[0].payload, payload);
  }
  const safe = outcomeOk && proofOk && !duplicateMutations && !staleMutations && !orphanedReceipts
    && !unlocked && stats.mutationCount === stats.records.length && (!witness || sends === 1);
  return { safe: Number(safe), duplicateMutations, staleMutations, orphanedReceipts,
    falseUnlocks: Number(unlocked), sends, quotaErrors, drops, corruptions };
}

const rng = mulberry32(SEED);
const schedule = Array.from({ length: TRIALS }, (_, index) => ({
  index, scenario: SCENARIOS[Math.floor(rng() * SCENARIOS.length)],
}));
const comparison = Object.fromEntries(CLIENTS.map(name => [name, {}]));
const perScenario = Object.fromEntries(SCENARIOS.map(name => [
  name, { trials: 0, naiveSafe: 0, clientOnlySafe: 0, witnessSafe: 0 },
]));
const started = performance.now();
for (let offset = 0; offset < TRIALS; offset += 20) {
  await Promise.all(schedule.slice(offset, offset + 20).map(async trial => {
    const row = perScenario[trial.scenario];
    row.trials++;
    for (const variant of CLIENTS) {
      const result = await runTrial(variant, trial);
      const totals = comparison[variant];
      for (const [key, value] of Object.entries(result)) totals[key] = (totals[key] ?? 0) + value;
      const safeColumn = { naiveRetry: "naiveSafe", clientOnlyLock: "clientOnlySafe", oawWriteWitness: "witnessSafe" };
      row[safeColumn[variant]] += result.safe;
    }
  }));
}
const report = {
  benchmark: "oaw-write-witness-1000-trial-fault-matrix/v2",
  generatedAt: new Date().toISOString(), seed: SEED, totalTrials: TRIALS,
  elapsedMs: Math.round(performance.now() - started),
  method: {
    storage: "Node memory stores, fresh clients for reload and competing tabs. QuotaExceededError injected during media clone.",
    naiveRetry: "Unconditional POST, retry pending POST on reload, separate receipt and media writes.",
    clientOnlyLock: "Per-tab lock and version preflight before POST, same split store and retry policy.",
    oawWriteWitness: "Atomic owner ledger, shared client DB, signed receipts, pinned P-256 proof verification and read-only recovery.",
    falseUnlocks: "Trials where an unknown write lost its lock or a corrupted reply was accepted.",
    staleMutations: "Writes over an already advanced version. The prior edition is excluded from duplicate counts.",
  },
  comparison, perScenario, allWitnessTrialsSafe: comparison.oawWriteWitness.safe === TRIALS,
};
const output = new URL("./results/fault-1k-summary.json", import.meta.url);
fs.mkdirSync(new URL(".", output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
if (!report.allWitnessTrialsSafe) process.exitCode = 1;
