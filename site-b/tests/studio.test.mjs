// SPDX-License-Identifier: Apache-2.0
// Node 22 unit & integration tests for Site B (Harborlight Community Radio Studio).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { STUDIO_CONFIG } from "../js/config.js";
import { parseHocon } from "../runtime/hocon.js";
import { verifyOwnerSignature } from "../witness/owner-adapter.mjs";
import { verifyMedia } from "../js/delivery.js";
import { deliveryEnvelope, exchange, pauseTrim } from "./publisher-window.mjs";
import { FALLBACK_PRODUCER_CUTS } from "../../site-a/js/interview-data.js";
import { getCutPlanSnapshot, getReleaseTermsSnapshot, reviewDelivery, STUDIO_CATALOG } from "../js/studio-data.js";
import { StudioPage } from "../js/studio-page.js";
import { auditEditions, playableWav } from "../js/edition-audit.js";
import { registerActions as registerBridgeActions } from "../bridge/bridge-actions.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SITE_B = path.resolve(__dirname, "..");

test("ledger counts duplicate keys or operations once per extra row and flags missing audio independently", () => {
  const wavBytes = Buffer.from("524946462600000057415645666d7420100000000100010080bb0000007701000200100064617461020000000000", "hex");
  const record = { resource: "episode", payloadDigest: "digest", keyCommitment: "key",
    payload: { cuts: [{ cutId: "doc", keptSamples: 1 }] },
    attachment: { cuts: [{ cutId: "doc", wavBytes }] } };
  assert.equal(playableWav(wavBytes), true);
  assert.equal(playableWav(wavBytes.slice(0, 44)), false);
  assert.equal(playableWav(new Uint8Array(46)), false);
  const same = auditEditions({ records: [record, structuredClone(record)], mutationCount: 2 });
  assert.equal(same.duplicates, 1);
  assert.equal(same.countMismatch, false);
  assert.equal(same.missingAudio.size, 0);
  const missing = { ...record, keyCommitment: "another key", attachment: undefined };
  const invalid = { ...record, payloadDigest: "different", attachment: { cuts: [] } };
  const audit = auditEditions({ records: [record, missing, invalid], mutationCount: 4 });
  assert.equal(audit.duplicates, 2);
  assert.equal(audit.countMismatch, true);
  assert.deepEqual([...audit.missingAudio], [missing, invalid]);
});

test("Radio revision 4 matches the vault preview and cuts exactly 10,080 samples from the sentence", () => {
  const { source, ...plan } = getCutPlanSnapshot("all");
  assert.equal(source, "live_peer_bridge");
  assert.deepEqual({ ...plan, source: FALLBACK_PRODUCER_CUTS.source }, FALLBACK_PRODUCER_CUTS);
  assert.equal(plan.revision, 4);
  const [cut] = plan.cuts;
  assert.equal(cut.cutId, "radio_bulletin");
  assert.equal(cut.clips[1].startSample - cut.clips[0].endSample, 10080);
  assert.deepEqual(cut.clips.map(c => [c.startSample, c.endSample]), [[72000, 89280], [99360, 182156], [312000, 371718]]);
  assert.doesNotMatch(JSON.stringify(plan), /archiveHandle|privateNotes|masterWavBytes|PRIVATE_SOURCE_TAG/);
  assert.equal(getCutPlanSnapshot("unknown").ok, false);
  const terms = getReleaseTermsSnapshot();
  assert.equal(terms.termsVersion, "HL-TERMS-v4");
  assert.deepEqual(terms.allowedPurposes, ["radio_bulletin"]);
  assert.deepEqual(terms.slotConstraints.radio_bulletin, { minDurationSec: 3, maxDurationSec: 5 });
});

function radioDelivery() {
  const plan = getCutPlanSnapshot();
  plan.cuts[0].clips = pauseTrim;
  return deliveryEnvelope(plan);
}

test("Harborlight refuses a split quote, wrong slot, stale version and file tampering", async () => {
  const broken = await deliveryEnvelope(getCutPlanSnapshot());
  assert.equal(reviewDelivery(broken).code, "SPLIT_QUOTE");
  const good = await radioDelivery();
  assert.equal(reviewDelivery(good).ok, true);
  assert.equal((await verifyMedia(good)).ok, true);
  const stale = structuredClone(good);
  stale.publicPayload.studioRevision = 3;
  assert.equal(reviewDelivery(stale).code, "STALE_REVISION");
  assert.equal((await verifyMedia(stale)).code, "PAYLOAD_MISMATCH");
  const tooLong = structuredClone(good);
  tooLong.publicPayload.cuts[0].clips = [{ startSample: 0, endSample: 240001 }];
  assert.equal(reviewDelivery(tooLong).code, "DURATION_OUT_OF_RANGE");
  const mislabeled = structuredClone(good);
  mislabeled.publicPayload.cuts[0].keptSamples++;
  assert.equal(reviewDelivery(mislabeled).code, "LENGTH_MISMATCH");
  const changed = structuredClone(good);
  changed.mediaCuts[0].wavBytes[100] ^= 1;
  assert.equal((await verifyMedia(changed)).code, "MEDIA_HASH_MISMATCH");
  good.mediaCuts[0].vttText = good.mediaCuts[0].vttText.replace("not ", "");
  assert.equal((await verifyMedia(good)).code, "MEDIA_HASH_MISMATCH");
});

test("A damaged delivery gets a signed refusal and its delayed original cannot save", async () => {
  const original = await radioDelivery();
  const damaged = structuredClone(original);
  damaged.mediaCuts[0].wavBytes[512] ^= 1;
  const send = data => exchange(new URL("../js/handoff.js", import.meta.url), STUDIO_CONFIG, data);
  const result = await send(damaged);
  assert.equal(result.status, "refused");
  assert.match(result.receipt.reason, /^MEDIA_HASH_MISMATCH/);
  assert.equal(result.receipt.mutated, false);
  assert.equal(await verifyOwnerSignature(result.receipt), true);
  const retry = await send(original);
  assert.deepEqual(retry.receipt, result.receipt);
  assert.equal((await new StudioPage().refreshAcceptedLedger()).mutationCount, 0);
});

test("A to B handoff with lost reply survives a new window and returns the signed receipt exactly once", async () => {
  const envelope = await radioDelivery();
  const handoff = options => exchange(new URL("../js/handoff.js", import.meta.url), STUDIO_CONFIG, envelope, options);
  await assert.rejects(handoff({ drop: true }), { code: "LOST_ACK_AFTER_COMMIT" });
  const saved = await handoff({ reconcile: true });
  assert.equal(saved.status, "committed");
  assert.equal(saved.savedEditionCount, 1);
  assert.equal(saved.receipt.payloadDigest, envelope.payloadDigest);
  assert.equal(saved.receipt.publicKeyJwk.crv, "P-256");
  const stats = await new StudioPage().refreshAcceptedLedger();
  assert.equal(await verifyOwnerSignature(saved.receipt, stats.publicKeyJwk), true);
  assert.equal(await verifyOwnerSignature({ ...saved.receipt, mutationCount: 2 }, stats.publicKeyJwk), false);
  assert.deepEqual(stats.records[0].attachment.cuts[0].wavBytes, envelope.mediaCuts[0].wavBytes);
  assert.equal(stats.records[0].attachment.cuts[0].vttText, envelope.mediaCuts[0].vttText);
  const replay = await handoff();
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.receipt, saved.receipt);
  assert.equal((await handoff({ reconcile: true })).mutationCount, 1);
});

test("Site B action bridge exposes ONLY read-only actions with exact callerOrigins (zero BRIDGE-01 penalties)", () => {
  const registered = [];
  registerBridgeActions({ register: (def) => registered.push(def) });
  assert.equal(registered.length, 2);
  for (const def of registered) {
    assert.equal(def.effect, "read");
    assert.equal(def.availability, "bridge");
    assert.ok(Array.isArray(def.callerOrigins) && def.callerOrigins.length === 1);
    assert.deepEqual(def.callerOrigins, [STUDIO_CONFIG.callerOrigin]);
    assert.equal(def.execute({}).ok, true);
  }
});

test("StudioPage enforces expectedVersion and validation on compliance sign-off", () => {
  const page = new StudioPage();
  const sel = page.selectDraft("radio_bulletin");
  assert.equal(sel.ok, true);
  assert.equal(sel.stateVersion, 1);

  const badVer = page.recordCompliance({
    editionId: STUDIO_CATALOG.editionId,
    producerNote: "Checked broadcast slot.",
    expectedVersion: 0,
  });
  assert.equal(badVer.ok, false);
  assert.match(badVer.reason, /Stale state version/);

  const shortNote = page.recordCompliance({
    editionId: STUDIO_CATALOG.editionId,
    producerNote: "ok",
    expectedVersion: 1,
  });
  assert.equal(shortNote.ok, false);

  const okRec = page.recordCompliance({
    editionId: STUDIO_CATALOG.editionId,
    producerNote: "Pause trim keeps both sentences in the slot.",
    expectedVersion: 1,
  });
  assert.equal(okRec.ok, true);
  assert.equal(okRec.stateVersion, 2);
  assert.equal(okRec.signOffId, "HL-SIGNOFF-001");
});

test("Site B manifest and HOCON isolate irreversible compliance sign-off on specialist", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(SITE_B, "agent-manifest.json"), "utf8"));
  const net = parseHocon(fs.readFileSync(path.join(SITE_B, "harborlight_studio.hocon"), "utf8"));
  assert.deepEqual(net.metadata.sample_queries, manifest.networks[0].sample_queries);
  assert.equal(manifest.networks[0].name, "harborlight_studio");
  assert.equal(manifest.networks[0].front_man, "producer_desk");
  assert.equal(manifest.llm_router.mock, false);
  assert.deepEqual(manifest.allowed_peers, []);
  assert.equal(net.tools[0].tools.includes("website_record_studio_acceptance"), false);
  assert.equal(net.tools[1].tools.includes("website_record_studio_acceptance"), true);
});
