// SPDX-License-Identifier: Apache-2.0
// Node 22+ tests for Site C (Northquay Podcast Syndicate).

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { registerActions as registerBridgeActions } from "../bridge/bridge-actions.js";
import {
  cutsForRevision,
  evaluateClips,
  getSyndicatePlanSnapshot,
  getSyndicateTermsSnapshot,
  readLiveRevision,
  reviewDelivery,
  REVISION_KEY,
  SYNDICATE_CATALOG,
  writeLiveRevision,
} from "../js/syndicate-data.js";
import { SyndicatePage } from "../js/syndicate-page.js";
import { parseHocon } from "../runtime/hocon.js";
import { SYNDICATE_CONFIG } from "../js/config.js";
import { deliveryEnvelope, exchange, pauseTrim } from "../../site-b/tests/publisher-window.mjs";
import { FALLBACK_SYNDICATE_CUTS } from "../../site-a/js/interview-data.js";
import { verifyMedia } from "../js/delivery.js";
import { createOwnerLedger, verifyOwnerSignature } from "../witness/owner-adapter.mjs";
import { domainHash } from "../witness/oaw-write-witness.mjs";

const SITE_C = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(SITE_C, name), "utf8"));

/** A browser environment: localStorage plus a document.cookie that keeps only name=value. */
function browser({ storage = new Map(), cookies = new Map() } = {}) {
  return {
    storage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    cookieJar: {
      lastWrite: "",
      get cookie() { return [...cookies].map(([k, v]) => `${k}=${v}`).join("; "); },
      set cookie(text) {
        this.lastWrite = text;
        const [name, value] = text.split(";")[0].split("=");
        cookies.set(name, value);
      },
    },
    cookies,
  };
}

const planFor = revision => getSyndicatePlanSnapshot("all", { revision, revisionSource: "first_party_storage" });
const handoff = (envelope, options) => exchange(new URL("../js/handoff.js", import.meta.url), SYNDICATE_CONFIG, envelope, options);

test("Revision 2 matches the vault chapter preview and Revision 3 adds a broken 4.5-second headline slot", () => {
  const { source, revisionSource, ...rev2 } = planFor(2);
  assert.equal(source, "live_peer_bridge");
  assert.equal(revisionSource, "first_party_storage");
  assert.deepEqual({ ...rev2, source: FALLBACK_SYNDICATE_CUTS.source }, FALLBACK_SYNDICATE_CUTS);
  assert.equal(rev2.cuts[0].durationSec, 8);
  assert.deepEqual(rev2.cuts[0].clips.map(c => [c.startSample, c.endSample]), [[0, 384000]]);
  assert.equal(getSyndicatePlanSnapshot("social_headline", { revision: 2 }).ok, false);

  const rev3 = planFor(3);
  assert.deepEqual(rev3.cuts.map(c => c.cutId), ["podcast_chapter", "social_headline"]);
  assert.ok(rev3.cuts.every(c => c.revision === 3));
  const headline = rev3.cuts[1];
  assert.deepEqual(headline.clips.map(c => [c.startSample, c.endSample]), [[72000, 89280], [99360, 182156], [312000, 371718]]);
  assert.equal(headline.durationSec.toFixed(2), "3.33");
  assert.equal(getSyndicateTermsSnapshot({ revision: 3 }).slotConstraints.social_headline.maxDurationSec, 4.5);
  assert.doesNotMatch(JSON.stringify(rev3), /archiveHandle|privateNotes|masterWavBytes|PRIVATE_SOURCE_TAG/);
});

test("The live revision survives reload and reaches a bridge frame with partitioned storage", () => {
  const firstParty = browser();
  assert.deepEqual(readLiveRevision(firstParty), { revision: 2, revisionSource: "published_default" });
  assert.equal(new SyndicatePage({ environment: firstParty }).selectRevision(3).ok, true);
  assert.equal(new SyndicatePage({ environment: firstParty }).revision, 3);

  // A third-party frame gets empty localStorage but, where allowed, the same cookie.
  const frame = browser({ cookies: firstParty.cookies });
  assert.deepEqual(readLiveRevision(frame), { revision: 3, revisionSource: "shared_cookie" });
  assert.match(firstParty.cookieJar.lastWrite, /SameSite=None; Secure/);

  // Blocked storage, a damaged value and an unknown revision all fall back to the default.
  const blocked = { get storage() { return { getItem() { throw new Error("blocked"); } }; }, cookieJar: null };
  assert.equal(readLiveRevision(blocked).revision, 2);
  assert.equal(readLiveRevision(browser({ storage: new Map([[REVISION_KEY, "99"]]) })).revision, 2);
  assert.throws(() => writeLiveRevision(4, firstParty), RangeError);
});

test("Every cut must independently preserve the quote and fit its slot to the sample", () => {
  const [chapter, social] = cutsForRevision(3);
  assert.equal(evaluateClips(chapter, chapter.clips).ok, true);
  assert.equal(evaluateClips(social, social.clips).code, "SPLIT_QUOTE");
  assert.equal(evaluateClips(social, pauseTrim).ok, true);
  assert.equal(evaluateClips(social, [{ startSample: 0, endSample: 216001 }]).code, "DURATION_OUT_OF_RANGE");
  assert.equal(evaluateClips(chapter, [{ startSample: 240001, endSample: 384000 }]).code, "DURATION_OUT_OF_RANGE");
  assert.equal(evaluateClips(chapter, [{ startSample: 0, endSample: 384001 }]).code, "INVALID_CLIPS");
  assert.equal(evaluateClips(chapter, [{ startSample: 72001, endSample: 384000 }]).code, "SPLIT_QUOTE");
  assert.equal(evaluateClips(chapter, [{ startSample: 182156, endSample: 384000 }]).ok, true);
});

test("Review rejects stale, incomplete and broken revisions and accepts a whole-quote repair", async () => {
  const { publicPayload } = await deliveryEnvelope(planFor(2));
  const review = (fields, liveRevision = 2) => reviewDelivery({ publicPayload: { ...publicPayload, ...fields }, liveRevision });
  assert.equal(review().ok, true);
  assert.equal(review({}, 3).code, "STALE_REVISION");
  assert.equal(review({ studioRevision: 3 }, 3).code, "INCOMPLETE_EDITION");
  assert.equal(review({ termsVersion: "HL-TERMS-v4" }).code, "STALE_TERMS");
  assert.equal(review({ editionId: "harborlight-school-vote" }).code, "WRONG_EDITION");
  const rev3 = planFor(3);
  const broken = await deliveryEnvelope(rev3);
  assert.equal(review(broken.publicPayload, 3).code, "SPLIT_QUOTE");
  rev3.cuts[1].clips = pauseTrim;
  const repaired = await deliveryEnvelope(rev3);
  assert.equal(review(repaired.publicPayload, 3).ok, true);
  assert.equal((await verifyMedia(repaired)).ok, true);
  repaired.mediaCuts[1].wavBytes[64] ^= 1;
  assert.equal((await verifyMedia(repaired)).code, "MEDIA_HASH_MISMATCH");
});

test("Northquay signs a stale refusal when revision 3 goes live during editor review", async () => {
  const request = await deliveryEnvelope(planFor(2));
  const stale = await handoff(request, { beforeConfirm: () => writeLiveRevision(3) });
  assert.equal(stale.status, "refused");
  assert.equal(stale.policyCode, "STALE_REVISION");
  assert.equal(stale.receipt.mutated, false);
  assert.equal(stale.receipt.code, "ATTEMPT_FENCED");
  assert.match(stale.receipt.reason, /^STALE_REVISION/);
  assert.equal(await verifyOwnerSignature(stale.receipt), true);
  assert.equal(await verifyOwnerSignature({ ...stale.receipt, reason: "edited" }), false);
  const lookup = await handoff(request, { reconcile: true });
  assert.deepEqual(lookup.receipt, stale.receipt);
  assert.equal(lookup.savedEditionCount, 0);
  assert.equal((await handoff(request)).status, "refused", "a delayed copy cannot save after the refusal");
});

test("A to C lost reply recovers the same signed receipt and media in a fresh window", async () => {
  const envelope = await deliveryEnvelope(planFor(2));
  await assert.rejects(handoff(envelope, { drop: true }), { code: "LOST_ACK_AFTER_COMMIT" });
  const saved = await handoff(envelope, { reconcile: true });
  assert.equal(saved.status, "committed");
  assert.equal(saved.receipt.payloadDigest, envelope.payloadDigest);
  assert.equal(saved.receipt.publicKeyJwk.crv, "P-256");
  assert.equal(saved.savedEditionCount, 1);
  const stats = await new SyndicatePage().refreshLedger();
  assert.equal(await verifyOwnerSignature(saved.receipt, stats.publicKeyJwk), true);
  const [cut] = stats.records[0].attachment.cuts;
  assert.deepEqual(cut.wavBytes, envelope.mediaCuts[0].wavBytes);
  assert.equal(cut.vttText, envelope.mediaCuts[0].vttText);
  assert.deepEqual((await handoff(envelope)).receipt, saved.receipt);
  assert.equal((await handoff(envelope, { reconcile: true })).mutationCount, 1);
});

test("A signed policy refusal closes the attempt but never hides an earlier save", async () => {
  const ledger = createOwnerLedger(`northquay-test-${crypto.randomUUID()}`);
  const { publicPayload: payload } = await deliveryEnvelope(planFor(2));
  const request = { resource: payload.editionId, expectedVersion: 0, payload, payloadDigest: await domainHash("args/v1", [payload]) };

  const late = { intentId: "intent-late", idempotencyKey: "key-late" };
  const refusal = await ledger.closeAttempt({ ...late, reason: "STALE_REVISION: Revision 3 is live." });
  assert.equal(refusal.status, "refused");
  assert.ok(refusal.receipt.signature);
  assert.equal((await ledger.accept({ ...late, ...request })).status, "refused");
  assert.equal((await ledger.getStats()).mutationCount, 0);

  const saved = { intentId: "intent-saved", idempotencyKey: "key-saved" };
  assert.equal((await ledger.accept({ ...saved, ...request })).status, "committed");
  assert.equal((await ledger.closeAttempt({ ...saved, reason: "STALE_REVISION" })).status, "committed");
  assert.equal((await ledger.getStats()).mutationCount, 1);
});

test("Clearances enforce expectedVersion and go stale when the revision changes", () => {
  const environment = browser();
  const page = new SyndicatePage({ environment });
  const clear = (fields) => page.recordClearance({
    editionId: SYNDICATE_CATALOG.editionId, editorNote: "Length and credit checked.", expectedVersion: page.stateVersion, ...fields,
  });

  const first = clear();
  assert.equal(first.ok, true);
  assert.equal(first.clearanceId, "NQ-CLEARANCE-001");
  assert.equal(first.revision, 2);
  assert.equal(page.getPlan().latestClearance.current, true);

  assert.equal(clear({ expectedVersion: 0 }).field, "expectedVersion");
  assert.equal(clear({ expectedVersion: undefined }).field, "expectedVersion");
  assert.equal(clear({ editorNote: "ok" }).field, "editorNote");
  assert.equal(clear({ editionId: "harborlight-school-vote" }).field, "editionId");

  const versionBeforeSwitch = page.stateVersion;
  const switched = page.selectRevision(3);
  assert.equal(switched.staleClearances, 1);
  assert.equal(page.getPlan().latestClearance.current, false);
  assert.equal(clear({ expectedVersion: versionBeforeSwitch }).field, "expectedVersion");
  assert.equal(page.selectRevision(3).changed, false);
  assert.equal(page.selectRevision(9).ok, false);

  // Another tab publishes Revision 2 after this tab read its version.
  const versionRead = page.getPlan().version;
  writeLiveRevision(2, environment);
  assert.equal(clear({ expectedVersion: versionRead }).field, "expectedVersion");
  assert.equal(page.revision, 2);
  assert.equal(page.clearanceRecords.length, 1);
});

test("The bridge exposes two reads to one exact caller origin", () => {
  const registered = [];
  registerBridgeActions({ register: (definition) => registered.push(definition) });
  assert.deepEqual(registered.map((d) => d.name), ["get_syndicate_plan", "get_syndicate_terms"]);
  for (const definition of registered) {
    assert.equal(definition.effect, "read");
    assert.equal(definition.availability, "bridge");
    assert.deepEqual(definition.callerOrigins, [SYNDICATE_CONFIG.callerOrigin]);
    assert.equal(definition.execute({}).ok, true);
  }
});

test("Only the clearance specialist can record an irreversible clearance", () => {
  const manifest = readJson("agent-manifest.json");
  const network = parseHocon(fs.readFileSync(path.join(SITE_C, "northquay_syndicate.hocon"), "utf8"));
  assert.deepEqual(network.metadata.sample_queries, manifest.networks[0].sample_queries);
  const agent = (name) => network.tools.find((t) => t.name === name);
  assert.equal(manifest.networks[0].front_man, "syndicate_editor");
  assert.equal(manifest.llm_router.mock, false);
  assert.equal(manifest.llm_router.publisher_funded, false);
  assert.equal(manifest.llm_router.base_url, "https://api.otari.ai/api/v1");
  assert.deepEqual(manifest.allowed_peers, []);
  assert.equal(manifest.peer_policy.mode, "closed");

  const write = "website_record_syndicate_clearance";
  assert.equal(agent("syndicate_editor").tools.includes(write), false);
  assert.equal(agent("syndicate_clearance_specialist").tools.includes(write), true);
  assert.deepEqual(agent("syndicate_editor").allow, {
    to_upstream: { sly_data: [] }, to_downstream: { sly_data: [] }, from_downstream: { sly_data: [] },
  });
});
