// SPDX-License-Identifier: Apache-2.0
// Top-level delivery confirmation and read-only status check on Origin C (Northquay).
// Speaks the same ots-handoff/v1 protocol as every other publisher the Narrator Vault uses.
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
import { readLiveRevision, reviewDelivery, SYNDICATE_CATALOG } from "./syndicate-data.js";
import { auditEditions, playableWav } from "./edition-audit.js";
import { createOwnerLedger, LostAcknowledgementError } from "../witness/owner-adapter.mjs";
import { domainHash } from "../witness/oaw-write-witness.mjs";

const HANDOFF_PROTOCOL = "ots-handoff/v1";

async function sha256HexBytes(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

const ledger = createOwnerLedger("northquay-syndicate-v1");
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

/** The delivery itself is damaged, so nothing in it can be trusted enough to sign for. */
function refuseDamaged(code, message, reason) {
  done = true;
  titleEl.textContent = "Delivery refused";
  showStatus(`${message} Nothing was saved.`, "err");
  reply("studio_result", { payload: { status: "refused", code, reason } });
}

/** The delivery is intact but breaks Northquay's policy. Sign the refusal and close the attempt. */
async function refusePolicy({ intentId, idempotencyKey }, verdict) {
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
    res.found ? "Returning the signed receipt to the Narrator Vault."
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
  const mediaCuts = Array.isArray(envelope.mediaCuts) ? envelope.mediaCuts : [];

  if (await domainHash("args/v1", [publicPayload]) !== payloadDigest) {
    refuseDamaged("PAYLOAD_MISMATCH", "The delivery details changed in transit.", "Received payload did not match SHA-256 commitment.");
    return;
  }
  const cuts = publicPayload?.cuts;
  if (!Array.isArray(cuts) || !cuts.length || new Set(cuts.map((c) => c.cutId)).size !== cuts.length) {
    refuseDamaged("MISSING_MEDIA", "The delivery needs distinct audio cuts.", "Invalid cut list.");
    return;
  }

  const verifiedMedia = [];
  for (const cutMeta of cuts) {
    const media = mediaCuts.find((m) => m.cutId === cutMeta.cutId);
    const wavBytes = media?.wavBytes instanceof Uint8Array ? media.wavBytes : new Uint8Array(media?.wavBytes);
    if (!playableWav(wavBytes, cutMeta.keptSamples) || typeof media?.vttText !== "string" || !media.vttText.startsWith("WEBVTT")) {
      refuseDamaged("MISSING_MEDIA", "Audio or captions are missing or damaged.", `Invalid media for ${cutMeta.cutId}.`);
      return;
    }
    const wavSha256 = await sha256HexBytes(wavBytes);
    const vttSha256 = await sha256HexBytes(media.vttText);
    if (wavSha256 !== cutMeta.wavSha256 || vttSha256 !== cutMeta.vttSha256) {
      refuseDamaged("MEDIA_HASH_MISMATCH", "The audio or captions have changed.", `Hash mismatch on ${cutMeta.cutId}.`);
      return;
    }
    if (new TextDecoder("latin1").decode(wavBytes.subarray(0, 4096)).includes("NR-4412")) {
      refuseDamaged("PRIVACY_VIOLATION", "The file contains a private archive ID.", "Private metadata detected in WAV header.");
      return;
    }
    verifiedMedia.push({
      cutId: cutMeta.cutId,
      title: cutMeta.title,
      purpose: cutMeta.purpose,
      outputDurationSec: Number((cutMeta.keptSamples / SYNDICATE_CATALOG.sampleRate).toFixed(2)),
      wavSha256,
      vttSha256,
      wavBytes,
      vttText: media.vttText,
    });
  }

  const live = readLiveRevision();
  const verdict = reviewDelivery({ publicPayload, mediaCuts: verifiedMedia, liveRevision: live.revision });
  if (!verdict.ok) {
    await refusePolicy({ intentId, idempotencyKey }, verdict);
    return;
  }

  const stats = await ledger.getStats();
  const summaryCard = document.createElement("div");
  summaryCard.className = "cut-card";
  addLine(summaryCard, "Verified sender", expectedCaller);
  addLine(summaryCard, "Approved for", `Revision ${live.revision} (live)`);
  addLine(summaryCard, "Credit", publicPayload.attribution || SYNDICATE_CATALOG.attributionRequired);
  addLine(summaryCard, "Audio removed", `${((publicPayload.totalExcisedSamples || 0) / SYNDICATE_CATALOG.sampleRate).toFixed(2)} s across these cuts`);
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
  confirmBtn.disabled = true;
  declineBtn.disabled = true;
  const { verifiedMedia, publicPayload, ...request } = activeSession;

  try {
    // The revision may have changed in another tab while the editor was listening.
    const verdict = reviewDelivery({ publicPayload, mediaCuts: verifiedMedia, liveRevision: readLiveRevision().revision });
    if (!verdict.ok) {
      await refusePolicy(activeSession, verdict);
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
        ? "Edition saved. Returning the signed receipt to the Narrator Vault."
        : "Northquay declined this save. Check the current edition in the ledger.",
      res.status === "committed" ? "ok" : "err",
    );
    reply("studio_result", { payload: res });
  } catch (error) {
    done = true;
    if (error instanceof LostAcknowledgementError || error?.code === "LOST_ACK_AFTER_COMMIT") {
      showStatus("Saved once. Reply withheld for this test. Reload the Narrator Vault and check the delivery status there.", "warn");
      reply("studio_drop_reply_simulated");
      return;
    }
    showStatus(
      error?.name === "QuotaExceededError"
        ? "This browser’s storage is full. The save was rolled back, including the audio and receipt."
        : "We couldn’t confirm the save. Check the delivery status in the Narrator Vault.",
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
    showStatus("We couldn’t record the decline. Check the delivery status in the Narrator Vault.", "err");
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
  if (!window.opener || event.source !== window.opener || event.origin !== expectedCaller) return;
  const msg = event.data;
  if (!msg || typeof msg !== "object" || msg.protocol !== HANDOFF_PROTOCOL) return;

  if (msg.type === "caller_hello") {
    announceReady();
    return;
  }
  // One window handles one delivery. A second port can't replace the first.
  if (msg.type === "caller_init" && event.ports?.[0] && !activePort) {
    activePort = event.ports[0];
    activeChallenge = msg.challenge;
    activePort.start();
    if (msg.mode === "reconcile") handleReconcile(msg.envelope).catch(failReview);
    else if (msg.mode === "commit") handleCommitReview(msg.envelope).catch(failReview);
  }
});

if (window.opener) {
  announceReady();
} else {
  titleEl.textContent = "No delivery to review";
  subtitleEl.textContent = "Start in the Narrator Vault and send an edition to Northquay to review it here.";
  showStatus("This window has no verified sender. Nothing was received or saved.", "warn");
}
