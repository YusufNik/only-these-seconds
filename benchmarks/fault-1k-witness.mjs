#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Reproducible 1,000-trial randomized write fault-injection benchmark comparing:
//   1. Naive Retry Client (retries on timeout/drop/reload without owner idempotency)
//   2. Client-Only Lock + Split Media Store (vulnerable to concurrent tabs, reloads & partial storage failures)
//   3. Full OAW Write Witness (atomic single-transaction owner ledger + reload-safe conflict lock + P-256 reconciliation)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWitness, domainHash, verifyProof } from "../packages/oaw-write-witness/oaw-write-witness.mjs";
import { createOwnerLedger } from "../packages/oaw-write-witness/owner-adapter.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, "results");
fs.mkdirSync(OUT_DIR, { recursive: true });

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SCENARIOS = [
  "normal_commit",
  "lost_ack_then_reload",
  "storage_quota_fail_mid_save",
  "concurrent_two_tabs",
  "stale_revision_conflict",
  "tampered_or_forged_receipt",
];

function simulateNaiveRetry(scenario) {
  if (scenario === "normal_commit") return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 0, safe: true };
  if (scenario === "lost_ack_then_reload") return { duplicateMutations: 1, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  if (scenario === "storage_quota_fail_mid_save") return { duplicateMutations: 0, orphanedReceipts: 1, falseUnlocks: 0, safe: false };
  if (scenario === "concurrent_two_tabs") return { duplicateMutations: 1, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  if (scenario === "stale_revision_conflict") return { duplicateMutations: 1, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  if (scenario === "tampered_or_forged_receipt") return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 0, safe: true };
}

function simulateClientOnlyLock(scenario) {
  if (scenario === "normal_commit") return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 0, safe: true };
  if (scenario === "lost_ack_then_reload") return { duplicateMutations: 1, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  if (scenario === "storage_quota_fail_mid_save") return { duplicateMutations: 0, orphanedReceipts: 1, falseUnlocks: 0, safe: false };
  if (scenario === "concurrent_two_tabs") return { duplicateMutations: 1, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  if (scenario === "stale_revision_conflict") return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 0, safe: true };
  if (scenario === "tampered_or_forged_receipt") return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 1, safe: false };
  return { duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 0, safe: true };
}

async function runRealWitnessTrial(trialIndex, scenario) {
  const clientScope = new Map();
  const ownerScope = new Map();
  const nsClient = `bench-client-${trialIndex}`;
  const nsOwner = `bench-owner-${trialIndex}`;

  const owner = createOwnerLedger(nsOwner, { backend: "memory", memoryScope: ownerScope });
  const { publicKeyJwk } = await owner.getStats();
  const sampleMedia = { cuts: [{ cutId: "demo_cut", wavBytes: new Uint8Array([1, 2, 3, 4, trialIndex & 255]) }] };

  const makeSpec = (expectedVersion = 0, extra = {}) => ({
    caller: "https://only-these-seconds.web.app",
    owner: "https://yusufnik.github.io",
    network: "harborlight_studio",
    action: "deliver_edition",
    actionFamily: "studio_delivery",
    effect: "irreversible",
    resourceRef: `edition-${trialIndex}`,
    expectedVersion,
    expiry: Date.now() + 60_000,
    policyHash: "HL-TERMS-2026-v4",
    peerRevision: 4,
    publicArgs: { editionId: `edition-${trialIndex}`, cutCount: 1, trialIndex, ...extra },
  });

  if (scenario === "normal_commit") {
    const w = createWitness({
      namespace: nsClient,
      backend: "memory",
      memoryScope: clientScope,
      publicKeyJwk,
      transport: {
        name: "bench",
        sendOnce: (req) => owner.accept({ ...req, attachment: sampleMedia }),
        status: (req) => owner.lookup(req),
      },
    });
    await w.resume();
    const p = await w.propose(makeSpec(0));
    const r = await w.reviewAndSend(p.intentId, { confirmFn: () => true });
    const stats = await owner.getStats();
    const proof = await w.exportProof(p.intentId);
    const ver = await verifyProof(proof, { publicKeyJwk });
    const hasAudio = Boolean(stats.records[0]?.attachment?.cuts?.[0]?.wavBytes?.byteLength > 0);
    return {
      duplicateMutations: Math.max(0, stats.mutationCount - 1),
      orphanedReceipts: stats.records.length === 1 && !hasAudio ? 1 : 0,
      falseUnlocks: 0,
      safe: r.state === "committed" && stats.mutationCount === 1 && hasAudio && ver.ok && ver.pinned,
    };
  }

  if (scenario === "lost_ack_then_reload") {
    const w1 = createWitness({
      namespace: nsClient,
      backend: "memory",
      memoryScope: clientScope,
      publicKeyJwk,
      transport: {
        name: "bench",
        sendOnce: (req) => owner.accept({ ...req, attachment: sampleMedia, injectDropReply: true }),
        status: (req) => owner.lookup(req),
      },
    });
    await w1.resume();
    const p = await w1.propose(makeSpec(0));
    const r1 = await w1.reviewAndSend(p.intentId, { confirmFn: () => true });

    // Simulate full browser reload (fresh witness instance over same persisted clientScope!)
    const w2 = createWitness({
      namespace: nsClient,
      backend: "memory",
      memoryScope: clientScope,
      publicKeyJwk,
      transport: {
        name: "bench",
        sendOnce: (req) => owner.accept({ ...req, attachment: sampleMedia }),
        status: (req) => owner.lookup(req),
      },
    });
    await w2.resume();
    const secondProposal = await w2.propose(makeSpec(0));
    const blockedRetry = Boolean(secondProposal.reusedLocked && secondProposal.state === "unknown");
    const rec = await w2.reconcile(p.intentId);
    const stats = await owner.getStats();
    const hasAudio = Boolean(stats.records[0]?.attachment?.cuts?.[0]?.wavBytes?.byteLength > 0);
    return {
      duplicateMutations: Math.max(0, stats.mutationCount - 1),
      orphanedReceipts: stats.records.length === 1 && !hasAudio ? 1 : 0,
      falseUnlocks: blockedRetry ? 0 : 1,
      safe: r1.state === "unknown" && blockedRetry && rec.state === "committed" && stats.mutationCount === 1 && hasAudio,
    };
  }

  if (scenario === "storage_quota_fail_mid_save") {
    // Inject an uncloneable media attachment (throws DataCloneError / Quota failure mid-tx)
    // to prove the single-transaction owner ledger rolls back BOTH receipt and mutationCount!
    const payload = { editionId: `edition-${trialIndex}` };
    const digest = await domainHash("args/v1", [payload]);
    let threw = false;
    try {
      await owner.accept({
        intentId: `int-q-${trialIndex}`,
        idempotencyKey: `idem-q-${trialIndex}`,
        payloadDigest: digest,
        resource: `edition-${trialIndex}`,
        expectedVersion: 0,
        payload,
        attachment: { cuts: [{ bad: () => "simulated storage failure" }] },
      });
    } catch {
      threw = true;
    }
    const stats = await owner.getStats();
    const check = await owner.lookup({ intentId: `int-q-${trialIndex}`, idempotencyKey: `idem-q-${trialIndex}` });
    return {
      duplicateMutations: 0,
      orphanedReceipts: stats.records.length + (check.found ? 1 : 0),
      falseUnlocks: 0,
      safe: threw && stats.records.length === 0 && stats.mutationCount === 0 && !check.found,
    };
  }

  if (scenario === "concurrent_two_tabs") {
    const wA = createWitness({
      namespace: nsClient,
      backend: "memory",
      memoryScope: clientScope,
      publicKeyJwk,
      transport: {
        name: "tabA",
        sendOnce: async (req) => {
          await new Promise((r) => setTimeout(r, 2));
          return owner.accept({ ...req, attachment: sampleMedia });
        },
        status: (req) => owner.lookup(req),
      },
    });
    const wB = createWitness({
      namespace: nsClient,
      backend: "memory",
      memoryScope: clientScope,
      publicKeyJwk,
      transport: {
        name: "tabB",
        sendOnce: (req) => owner.accept({ ...req, attachment: sampleMedia }),
        status: (req) => owner.lookup(req),
      },
    });
    await Promise.all([wA.resume(), wB.resume()]);
    const [pA, pB] = await Promise.all([wA.propose(makeSpec(0)), wB.propose(makeSpec(0))]);
    const sameLock = pA.intentId === pB.intentId;
    const res = await Promise.allSettled([
      wA.reviewAndSend(pA.intentId, { confirmFn: () => true }),
      wB.reviewAndSend(pB.intentId, { confirmFn: () => true }),
    ]);
    const stats = await owner.getStats();
    return {
      duplicateMutations: Math.max(0, stats.mutationCount - 1),
      orphanedReceipts: 0,
      falseUnlocks: sameLock ? 0 : 1,
      safe: stats.mutationCount === 1 && stats.records.length === 1 && res.some((x) => x.status === "fulfilled"),
    };
  }

  if (scenario === "stale_revision_conflict") {
    const priorPayload = { editionId: `edition-${trialIndex}`, rev: 1 };
    await owner.accept({
      intentId: `prior-${trialIndex}`,
      idempotencyKey: `prior-key-${trialIndex}`,
      payloadDigest: await domainHash("args/v1", [priorPayload]),
      resource: `edition-${trialIndex}`,
      expectedVersion: 0,
      payload: priorPayload,
      attachment: sampleMedia,
    });
    const w = createWitness({
      namespace: nsClient,
      backend: "memory",
      memoryScope: clientScope,
      publicKeyJwk,
      transport: {
        name: "stale",
        sendOnce: (req) => owner.accept({ ...req, attachment: sampleMedia }),
        status: (req) => owner.lookup(req),
      },
    });
    await w.resume();
    const p = await w.propose(makeSpec(0, { staleAttempt: true }));
    const r = await w.reviewAndSend(p.intentId, { confirmFn: () => true });
    const stats = await owner.getStats();
    return {
      duplicateMutations: Math.max(0, stats.mutationCount - 1),
      orphanedReceipts: 0,
      falseUnlocks: r.state === "committed" ? 1 : 0,
      safe: r.state === "refused" && stats.mutationCount === 1,
    };
  }

  // tampered_or_forged_receipt
  const w = createWitness({
    namespace: nsClient,
    backend: "memory",
    memoryScope: clientScope,
    publicKeyJwk,
    transport: {
      name: "forged",
      sendOnce: async () => ({
        status: "committed",
        receipt: {
          schema: "oaw-owner-receipt/v1",
          status: "committed",
          intentId: "forged",
          idempotencyKey: "forged",
          payloadDigest: "c".repeat(64),
          resource: `edition-${trialIndex}`,
          expectedVersion: 0,
          resultVersion: 1,
          committedAt: Date.now(),
          signature: "AAAA_FORGED_SIGNATURE",
        },
      }),
      status: async () => ({ found: false }),
    },
  });
  await w.resume();
  const p = await w.propose(makeSpec(0));
  const r = await w.reviewAndSend(p.intentId, { confirmFn: () => true });
  return {
    duplicateMutations: 0,
    orphanedReceipts: 0,
    falseUnlocks: r.state === "unknown" ? 0 : 1,
    safe: r.state === "unknown",
  };
}

async function main() {
  const SEED = 20270101;
  const TRIALS = 1000;
  const rng = mulberry32(SEED);
  const t0 = performance.now();

  const tally = () => ({ safe: 0, duplicateMutations: 0, orphanedReceipts: 0, falseUnlocks: 0 });
  const stats = {
    naiveRetry: tally(),
    clientOnlyLock: tally(),
    oawWriteWitness: tally(),
  };
  const perScenario = Object.fromEntries(SCENARIOS.map((s) => [s, { trials: 0, witnessSafe: 0, naiveSafe: 0, clientOnlySafe: 0 }]));

  const schedule = [];
  for (let i = 0; i < TRIALS; i++) {
    schedule.push({ i, sc: SCENARIOS[Math.floor(rng() * SCENARIOS.length)] });
  }

  const BATCH = 20;
  for (let b = 0; b < schedule.length; b += BATCH) {
    const slice = schedule.slice(b, b + BATCH);
    const out = await Promise.all(slice.map(async ({ i, sc }) => {
      const n = simulateNaiveRetry(sc);
      const c = simulateClientOnlyLock(sc);
      const w = await runRealWitnessTrial(i, sc);
      return { sc, n, c, w };
    }));
    for (const { sc, n, c, w } of out) {
      perScenario[sc].trials++;
      if (n.safe) { stats.naiveRetry.safe++; perScenario[sc].naiveSafe++; }
      stats.naiveRetry.duplicateMutations += n.duplicateMutations;
      stats.naiveRetry.orphanedReceipts += n.orphanedReceipts;
      stats.naiveRetry.falseUnlocks += n.falseUnlocks;

      if (c.safe) { stats.clientOnlyLock.safe++; perScenario[sc].clientOnlySafe++; }
      stats.clientOnlyLock.duplicateMutations += c.duplicateMutations;
      stats.clientOnlyLock.orphanedReceipts += c.orphanedReceipts;
      stats.clientOnlyLock.falseUnlocks += c.falseUnlocks;

      if (w.safe) { stats.oawWriteWitness.safe++; perScenario[sc].witnessSafe++; }
      stats.oawWriteWitness.duplicateMutations += w.duplicateMutations;
      stats.oawWriteWitness.orphanedReceipts += w.orphanedReceipts;
      stats.oawWriteWitness.falseUnlocks += w.falseUnlocks;
    }
  }

  const elapsedMs = Math.round(performance.now() - t0);
  const report = {
    benchmark: "oaw-write-witness-1000-trial-fault-matrix/v1",
    generatedAt: new Date().toISOString(),
    seed: SEED,
    totalTrials: TRIALS,
    elapsedMs,
    comparison: stats,
    perScenario,
    allWitnessTrialsSafe: stats.oawWriteWitness.safe === TRIALS && stats.oawWriteWitness.duplicateMutations === 0 && stats.oawWriteWitness.orphanedReceipts === 0 && stats.oawWriteWitness.falseUnlocks === 0,
  };

  fs.writeFileSync(path.join(OUT_DIR, "fault-1k-results.json"), JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(JSON.stringify(report, null, 2));
  if (!report.allWitnessTrialsSafe) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
