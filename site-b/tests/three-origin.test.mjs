// SPDX-License-Identifier: Apache-2.0
// Exercise the real vault, publisher adapters, handoff ports and signed receipts.
import assert from "node:assert/strict";
import test from "node:test";
import { VaultPage } from "../../site-a/js/vault-page.js";
import { STUDIO_CONFIG } from "../js/config.js";
import { SYNDICATE_CONFIG } from "../../site-c/js/config.js";
import { writeLiveRevision } from "../../site-c/js/syndicate-data.js";
import { exchange } from "./publisher-window.mjs";

test("Both publishers keep independent locks through vault reload, stale refusal and a new two-cut delivery", async () => {
  let drop = false;
  let revision = 2;
  const memoryScope = new Map();
  const dispatches = [];
  const handoff = async ({ peerOrigin, mode, envelope, handoffUrl }) => {
    const podcast = peerOrigin === SYNDICATE_CONFIG.selfOrigin;
    const owner = podcast ? SYNDICATE_CONFIG : STUDIO_CONFIG;
    assert.equal(peerOrigin, owner.selfOrigin);
    assert.equal(handoffUrl, owner.selfBaseUrl + "/handoff.html");
    if (mode === "commit") {
      dispatches.push(peerOrigin);
      assert.equal(envelope.publicPayload.editionId, envelope.resource);
      assert.doesNotMatch(JSON.stringify(envelope.publicPayload), /archiveHandle|privateNotes|masterWavBytes|PRIVATE_SOURCE_TAG/);
    } else {
      assert.deepEqual(Object.keys(envelope).sort(), ["idempotencyKey", "intentId"]);
    }
    const moduleUrl = new URL(podcast ? "../../site-c/js/handoff.js" : "../js/handoff.js", import.meta.url);
    return exchange(moduleUrl, owner, envelope, {
      drop, reconcile: mode === "reconcile", beforeOpen: () => { if (podcast) writeLiveRevision(revision); },
    });
  };
  const vault = () => {
    const page = new VaultPage({ memoryScope, handoff });
    page.openConsentDialog = async () => true;
    const readRevision = page.readPodcastWindow.bind(page);
    page.readPodcastWindow = () => exchange(
      new URL("../../site-c/js/handoff.js", import.meta.url), SYNDICATE_CONFIG, null,
      { readRevision, beforeOpen: () => writeLiveRevision(revision) },
    );
    return page;
  };

  const first = vault();
  await first.ensureMasterLoaded();
  assert.equal((await first.deliverSealedPackageToStudio("harborlight")).ok, false);
  assert.equal(dispatches.length, 0);
  assert.equal((await first.applyPauseTrims()).ok, true);
  drop = true;
  for (const target of ["harborlight", "northquay"]) {
    assert.equal((await first.deliverSealedPackageToStudio(target)).state, "unknown");
  }
  assert.deepEqual(dispatches, [STUDIO_CONFIG.selfOrigin, SYNDICATE_CONFIG.selfOrigin]);

  const restored = vault();
  await restored.applyPauseTrims();
  await restored.initWitness();
  for (const target of ["harborlight", "northquay"]) {
    assert.equal(restored.intents(target)[0].state, "unknown");
    assert.equal((await restored.deliverSealedPackageToStudio(target)).locked, true);
  }
  assert.equal(dispatches.length, 2);
  const receipts = [];
  for (const target of ["northquay", "harborlight"]) {
    const result = await restored.reconcileUnknownIntent(null, target);
    assert.equal(result.state, "committed");
    const proof = await restored.witness.exportProof(result.intentId);
    const verified = await restored.witness.verifyProof(proof, { trustedHead: result.head });
    assert.equal(verified.ownerVerified, true);
    receipts.push(proof.events.at(-1).data.ownerEvidence);
    if (target === "northquay") assert.equal(restored.intents("harborlight")[0].state, "unknown");
  }
  assert.equal(dispatches.length, 2);
  assert.notEqual(receipts[0].keyThumbprint, receipts[1].keyThumbprint);

  // A previous save cannot authorize a different edition. Withdraw the second
  // line to create a distinct, still in-slot chapter under the older plan.
  drop = false;
  revision = 3;
  await restored.setSentenceWithdrawal({ cueId: "cue-2", withdrawn: true });
  const stale = await restored.deliverSealedPackageToStudio("northquay");
  assert.equal(stale.state, "refused");
  const staleProof = await restored.witness.exportProof(stale.intentId);
  assert.match(staleProof.events.at(-1).data.ownerEvidence.reason, /^STALE_REVISION/);
  await restored.resetEdits();
  await restored.refreshPodcast();
  assert.equal(restored.results.northquay.ready, false);
  assert.equal(restored.results.northquay.cuts[1].cutId, "social_headline");
  restored.headline = true;
  await restored.changed(["northquay"]);
  const updated = await restored.deliverSealedPackageToStudio("northquay");
  assert.equal(updated.state, "committed");
  assert.equal(updated.resultVersion, 2);
  assert.equal(updated.publicArgs.cuts.length, 2);
  assert.equal(updated.publicArgs.cuts[1].keptSamples, 196800);
  assert.equal(dispatches.length, 4);
});
