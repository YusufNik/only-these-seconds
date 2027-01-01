// SPDX-License-Identifier: Apache-2.0
// Top-level delivery confirmation and read-only status check on Origin C (Northquay).
// Speaks the same ots-handoff/v1 protocol as every other publisher the Contributor Vault uses.
//
// Guarantees:
//   - Accepts a MessagePort only from window.opener at SYNDICATE_CONFIG.callerOrigin.
//   - Recomputes the SHA-256 digest of every WAV and WebVTT file it receives.
//   - Refuses a delivery approved for a revision that is no longer live, both when it
//     arrives and again when the editor confirms. Policy refusals return a signed receipt
//     that also closes the attempt, so a late copy can't save.
//   - Saves the audio, record and signed receipt in one IndexedDB transaction.
//   - "Simulate lost reply" saves first and then withholds the receipt, so the caller must
//     recover it with the read-only status check.

import { SYNDICATE_CONFIG } from "./config.js";
import { readLiveRevision, reviewDelivery, SYNDICATE_CATALOG, getSyndicatePlanSnapshot, withRevisionLock } from "./syndicate-data.js";
import { auditEditions } from "./edition-audit.js";
import { createOwnerLedger, LostAcknowledgementError } from "../witness/owner-adapter.mjs";
import { verifyMedia } from "./delivery.js";

const HANDOFF_PROTOCOL = "ots-handoff/v1";

// The caller names its popups. Never let another publisher replace this pending review.
window.name = "";

const ledger = createOwnerLedger("northquay-syndicate-v4");
const expectedCaller = new URL(SYNDICATE_CONFIG.callerOrigin).origin;
const eyebrowEl = document.querySelector("#handoff-eyebrow");
const titleEl = document.querySelector("#handoff-title");
const subtitleEl = document.querySelector("#handoff-subtitle");
const bodyEl = document.querySelector("#handoff-body");
const faultBox = document.querySelector("#handoff-fault-box");
const dropToggle = document.querySelector("#inject-drop-reply");
const actionsBar = document.querySelector("#handoff-actions");
const confirmBtn = document.querySelector("#handoff-confirm-btn");
const declineBtn = document.querySelector("#handoff-decline-btn");
const statusEl = document.querySelector("#handoff-status");

document.querySelector("#handoff-origin-pill").title = window.location.origin;

let activePort = null;
let activeChallenge = null;
let activeSession = null;
let done = false;

function reply(type, fields = {}) {
  activePort.postMessage({ protocol: HANDOFF_PROTOCOL, challenge: activeChallenge, type, ...fields });
}

function announceReady() {
  window.opener.postMessage(
    { protocol: HANDOFF_PROTOCOL, type: "studio_ready", revision: readLiveRevision().revision },
    expectedCaller,
  );
}

function showStatus(text, kind = "") {
  statusEl.hidden = false;
  statusEl.textContent = text;
  statusEl.className = `status-banner${kind ? ` ${kind}` : ""}`;
  statusEl.scrollIntoView({ block: "nearest" });
}

function addLine(parent, label, value) {
  const row = document.createElement("div");
  row.className = "handoff-line";
  const k = document.createElement("span");
  k.textContent = label;
  const v = document.createElement("strong");
  v.textContent = String(value);
  row.append(k, v);
  parent.append(row);
}

// Fence only the authenticated attempt identifiers. No unverified file or
// payload is signed. A delayed retry cannot save a rejected attempt.
async function refuseAttempt({ intentId, idempotencyKey }, verdict) {
  done = true;
  faultBox.hidden = true;
  actionsBar.hidden = true;
  const closed = await ledger.closeAttempt({ intentId, idempotencyKey, reason: `${verdict.code}: ${verdict.reason}` });
  if (closed.status === "committed") {
    // This exact attempt was saved earlier, before the revision changed.
    titleEl.textContent = "Already saved";
    showStatus("This delivery was saved earlier. Returning its signed receipt.", "ok");
    reply("studio_result", { payload: closed });
    return;
  }
  titleEl.textContent = verdict.code === "STALE_REVISION" ? "This approval is out of date" : "Delivery refused";
  showStatus(`${verdict.reason} Nothing was saved.`, "err");
  reply("studio_result", { payload: { ...closed, policyCode: verdict.code } });
}

async function handleReconcile(envelope) {
  eyebrowEl.textContent = "Delivery status";
  titleEl.textContent = "Checking the ledger…";
  subtitleEl.textContent = "We’re looking for the signed receipt. This check can’t save another copy.";
  bodyEl.replaceChildren();

  const res = await ledger.lookup({ intentId: envelope.intentId, idempotencyKey: envelope.idempotencyKey });
  const stats = await ledger.getStats();
  const audit = auditEditions(stats);

  const card = document.createElement("div");
  card.className = "cut-card";
  addLine(card, "Verified sender", expectedCaller);
  addLine(card, "Delivery", res.found ? (res.status === "committed" ? "Saved" : "Declined") : "No receipt yet");
  addLine(card, "Saved editions", stats.records.length);
  addLine(card, "Duplicates", audit.duplicates);
  if (audit.countMismatch) addLine(card, "Warning", "Save count and ledger rows disagree");
  if (audit.missingAudio.size) addLine(card, "Missing or invalid audio", audit.missingAudio.size);
  bodyEl.append(card);

  titleEl.textContent = res.found
    ? (res.status === "committed" ? "Already saved" : "Delivery declined")
    : "No matching edition found";
  showStatus(
    res.found ? "Returning the signed receipt to the Contributor Vault."
      : "Send stays locked until Northquay can confirm what happened.",
    res.found ? "ok" : "warn",
  );
  reply("studio_result", {
    payload: {
      found: res.found,
      status: res.status,
      receipt: res.receipt || null,
      mutationCount: stats.mutationCount,
      savedEditionCount: stats.records.length,
    },
  });
  done = true;
}

async function handleCommitReview(envelope) {
  eyebrowEl.textContent = "Editor confirmation";
  titleEl.textContent = "Review the cleared audio";
  subtitleEl.textContent = "Listen to each cut and check the credit before saving this edition to Northquay’s ledger.";
  bodyEl.replaceChildren();

  const { intentId, idempotencyKey, payloadDigest, resource, expectedVersion, publicPayload } = envelope;
  const media = await verifyMedia(envelope);
  if (!media.ok) {
    await refuseAttempt({ intentId, idempotencyKey }, media);
    return;
  }
  const { verifiedMedia } = media;
  const live = readLiveRevision();
  const verdict = reviewDelivery({ publicPayload, liveRevision: live.revision });
  if (!verdict.ok) {
    await refuseAttempt({ intentId, idempotencyKey }, verdict);
    return;
  }

  const stats = await ledger.getStats();
  const summaryCard = document.createElement("div");
  summaryCard.className = "cut-card";
  addLine(summaryCard, "Verified sender", expectedCaller);
  addLine(summaryCard, "Approved for", `Revision ${live.revision} (live)`);
  addLine(summaryCard, "Credit", publicPayload.attribution || SYNDICATE_CATALOG.attributionRequired);
  const totalSamples = publicPayload.cuts.reduce((sum, cut) => sum + cut.keptSamples, 0);
  addLine(summaryCard, "Running time", `${(totalSamples / SYNDICATE_CATALOG.sampleRate).toFixed(2)} s total`);
  if (expectedVersion !== (stats.versions[resource] ?? 0)) {
    addLine(summaryCard, "Edition changed", "Check the ledger before saving.");
  }
  bodyEl.append(summaryCard);

  for (const cut of verifiedMedia) {
    const item = document.createElement("div");
    item.className = "accepted-item";
    const h2 = document.createElement("h2");
    h2.textContent = `${cut.title} · ${cut.outputDurationSec} s`;
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.setAttribute("aria-label", cut.title);
    audio.src = URL.createObjectURL(new Blob([cut.wavBytes], { type: "audio/wav" }));
    const pre = document.createElement("pre");
    pre.className = "vtt-pre";
    pre.textContent = cut.vttText;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Audio and captions verified. View captions";
    details.append(summary, pre);
    item.append(h2, audio, details);
    bodyEl.append(item);
  }

  activeSession = { intentId, idempotencyKey, payloadDigest, resource, expectedVersion, publicPayload, verifiedMedia };
  faultBox.hidden = false;
  actionsBar.hidden = false;
  confirmBtn.focus({ preventScroll: true });
}

confirmBtn.addEventListener("click", async () => {
  if (!activeSession || done) return;
  done = true;
  confirmBtn.disabled = true;
  declineBtn.disabled = true;
  const { verifiedMedia, publicPayload, ...request } = activeSession;

  try {
    await withRevisionLock(async () => {
      // Recheck under the same lock that publishes a revision in any other tab.
      const verdict = reviewDelivery({ publicPayload, mediaCuts: verifiedMedia, liveRevision: readLiveRevision().revision });
      if (!verdict.ok) {
        await refuseAttempt(activeSession, verdict);
        return;
      }
      const res = await ledger.accept({
        ...request,
        payload: publicPayload,
        attachment: { editionId: publicPayload.editionId, cuts: verifiedMedia },
        injectDropReply: dropToggle.checked,
      });
      done = true;
      showStatus(
        res.status === "committed"
          ? "Edition saved. Returning the signed receipt to the Contributor Vault."
          : "Northquay declined this save. Check the current edition in the ledger.",
        res.status === "committed" ? "ok" : "err",
      );
      reply("studio_result", { payload: res });
    });
  } catch (error) {
    done = true;
    if (error instanceof LostAcknowledgementError || error?.code === "LOST_ACK_AFTER_COMMIT") {
      showStatus("Saved once. Reply withheld for this test. Reload the Contributor Vault and choose “Check what Northquay saved”.", "warn");
      reply("studio_drop_reply_simulated");
      return;
    }
    showStatus(
      error?.name === "QuotaExceededError"
        ? "This browser’s storage is full. The save was rolled back, including the audio and receipt."
        : "We couldn’t confirm the save. Check the delivery status in the Contributor Vault.",
      "err",
    );
    reply("studio_error", { code: error?.code || "STUDIO_ERROR", message: error?.message || "Unknown error" });
  }
});

declineBtn.addEventListener("click", async () => {
  if (!activeSession || done) return;
  confirmBtn.disabled = true;
  declineBtn.disabled = true;
  done = true;
  try {
    const closed = await ledger.closeAttempt({
      intentId: activeSession.intentId,
      idempotencyKey: activeSession.idempotencyKey,
      reason: "Northquay's editor declined this edition and asked for a new cut.",
    });
    showStatus("Edition declined. We’ve asked the narrator for a new cut.", "err");
    reply("studio_result", { payload: closed });
  } catch (error) {
    showStatus("We couldn’t record the decline. Check the delivery status in the Contributor Vault.", "err");
    reply("studio_error", { code: error?.code || "STUDIO_ERROR", message: error?.message || "Unknown error" });
  }
});

function failReview(error) {
  done = true;
  console.error("Delivery check failed", error);
  showStatus("We couldn’t check this delivery. Nothing was saved from this window.", "err");
  reply("studio_error", { code: error?.code || "STUDIO_ERROR", message: error?.message || "Unknown error" });
}

window.addEventListener("message", (event) => {
  if (window.location.hash === "#revision" || !window.opener || event.source !== window.opener || event.origin !== expectedCaller) return;
  const msg = event.data;
  if ((window.top && window.top !== window) || !msg || typeof msg !== "object" || msg.protocol !== HANDOFF_PROTOCOL) return;

  if (msg.type === "caller_hello") {
    announceReady();
    return;
  }
  // One window handles one delivery. A second port can't replace the first.
  if (msg.type === "caller_init" && event.ports?.[0] && !activePort && msg.callerOrigin === expectedCaller &&
      typeof msg.challenge === "string" && msg.challenge && ["commit", "reconcile"].includes(msg.mode)) {
    activePort = event.ports[0];
    activeChallenge = msg.challenge;
    activePort.start();
    // A browser must never acknowledge an ephemeral in-memory save.
    if (typeof Window !== "undefined" && !globalThis.indexedDB) {
      failReview(new Error("Durable browser storage is unavailable."));
      return;
    }
    if (msg.mode === "reconcile") handleReconcile(msg.envelope).catch(failReview);
    else if (msg.mode === "commit") handleCommitReview(msg.envelope).catch(failReview);
  }
});

if (window.opener && window.location.hash === "#revision") {
  // Browsers may partition a bridge iframe’s storage. Read only the public plan
  // in the first-party context, without accepting any delivery on this page.
  const plan = getSyndicatePlanSnapshot();
  titleEl.textContent = `Revision ${plan.revision} is live`;
  subtitleEl.textContent = "Returning the public plan to the Contributor Vault.";
  window.opener.postMessage({ protocol: HANDOFF_PROTOCOL, type: "syndicate_plan", plan }, expectedCaller);
  setTimeout(() => window.close(), 250);
} else if (window.opener) {
  announceReady();
} else {
  titleEl.textContent = "No delivery to review";
  subtitleEl.textContent = "Start in the Contributor Vault and send an edition to Northquay to review it here.";
  showStatus("This window has no verified sender. Nothing was received or saved.", "warn");
}
