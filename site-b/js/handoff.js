// SPDX-License-Identifier: Apache-2.0
// Top-level sealed handoff & read-only status reconciliation console on Origin B (Harborlight Studio).
//
// Security guarantees:
//   - Accepts MessageChannel transfer ONLY from window.opener matching STUDIO_CONFIG.callerOrigin.
//   - Recomputes SHA-256 digests of every received WAV and WebVTT artifact independently on Origin B.
//   - Commits durably in Origin B's first-party IndexedDB via owner-adapter.mjs (idempotent, ECDSA P-256 signed).
//   - Optional "Simulate Lost Acknowledgement" commits durably FIRST, then sends a simulated drop notice
//     without returning the receipt so Origin A enters locked UNKNOWN state and must reconcile!

import { STUDIO_CONFIG } from "./config.js";
import { STUDIO_CATALOG } from "./studio-data.js";
import { createOwnerLedger, LostAcknowledgementError } from "../witness/owner-adapter.mjs";
import { domainHash } from "../witness/oaw-write-witness.mjs";

const HANDOFF_PROTOCOL = "ots-handoff/v1";
const MEDIA_DB_NAME = "ots-studio-media/v1";

async function sha256HexBytes(data) {
  const bytes = typeof data === "string"
    ? new TextEncoder().encode(data)
    : (data instanceof Uint8Array ? data : new Uint8Array(data));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function saveMediaRecord(record) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open(MEDIA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("editions")) {
        req.result.createObjectStore("editions", { keyPath: "intentId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  await new Promise((resolve, reject) => {
    const tx = db.transaction("editions", "readwrite");
    tx.objectStore("editions").put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

const ledger = createOwnerLedger("harborlight-studio-v1");
const expectedCaller = new URL(STUDIO_CONFIG.callerOrigin).origin;
const originPill = document.querySelector("#handoff-origin-pill");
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

if (originPill) originPill.title = window.location.origin;

let activePort = null;
let activeChallenge = null;
let activeSession = null;
let done = false;

function showStatus(text, kind = "") {
  if (!statusEl) return;
  statusEl.hidden = false;
  statusEl.textContent = text;
  statusEl.className = `status-banner${kind ? ` ${kind}` : ""}`;
  statusEl.scrollIntoView({ block: "nearest" });
}

function addLine(parent, label, value, mono = false) {
  const row = document.createElement("div");
  row.className = "handoff-line";
  const k = document.createElement("span");
  k.textContent = label;
  const v = document.createElement("strong");
  if (mono) v.className = "mono";
  v.textContent = String(value);
  row.append(k, v);
  parent.append(row);
}

async function handleReconcile(envelope) {
  eyebrowEl.textContent = "Delivery status";
  titleEl.textContent = "Checking the studio ledger…";
  subtitleEl.textContent = "We’re looking for the signed receipt. Checking the ledger can’t save another copy.";
  bodyEl.replaceChildren();

  const res = await ledger.lookup({
    intentId: envelope.intentId,
    idempotencyKey: envelope.idempotencyKey,
  });
  const stats = await ledger.getStats();

  const card = document.createElement("div");
  card.className = "cut-card";
  addLine(card, "Verified sender", expectedCaller, true);
  addLine(card, "Delivery", res.found ? (res.status === "committed" ? "Saved" : "Declined") : "No receipt yet");
  addLine(card, "Saved editions", stats.records.length);
  addLine(card, "Duplicates", Math.max(0, stats.mutationCount - stats.records.length));
  bodyEl.append(card);

  titleEl.textContent = res.found
    ? (res.status === "committed" ? "Already saved" : "Delivery declined")
    : "No matching edition found";

  showStatus(
    res.found ? "Returning the signed receipt to the Narrator Vault."
      : "Send stays locked until the studio can confirm what happened.",
    res.found ? "ok" : "warn",
  );

  activePort.postMessage({
    protocol: HANDOFF_PROTOCOL,
    challenge: activeChallenge,
    type: "studio_result",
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
  eyebrowEl.textContent = "Studio confirmation · Origin B";
  titleEl.textContent = "Review the cleared audio";
  subtitleEl.textContent = "Check the edits and credit before saving this edition in Harborlight Radio’s ledger.";
  bodyEl.replaceChildren();

  const { intentId, idempotencyKey, payloadDigest, resource, expectedVersion, publicPayload, mediaCuts } = envelope;

  // Verify payloadDigest matches canonical publicPayload independently on Origin B.
  const computedArgsDigest = await domainHash("args/v1", [publicPayload]);
  if (computedArgsDigest !== payloadDigest) {
    showStatus("The delivery details changed in transit. Nothing was saved.", "err");
    activePort.postMessage({
      protocol: HANDOFF_PROTOCOL,
      challenge: activeChallenge,
      type: "studio_result",
      payload: {
        status: "refused",
        code: "PAYLOAD_MISMATCH",
        reason: "Received payload did not match SHA-256 commitment.",
      },
    });
    done = true;
    return;
  }

  // Verify every WAV and VTT byte buffer against its declared SHA-256 digest.
  const verifiedMedia = [];
  for (const cutMeta of publicPayload.cuts || []) {
    const media = (mediaCuts || []).find((m) => m.cutId === cutMeta.cutId);
    if (!media || !media.wavBytes) {
      showStatus("An audio file is missing. Nothing was saved.", "err");
      activePort.postMessage({
        protocol: HANDOFF_PROTOCOL,
        challenge: activeChallenge,
        type: "studio_result",
        payload: { status: "refused", code: "MISSING_MEDIA", reason: `Missing WAV bytes for ${cutMeta.cutId}.` },
      });
      done = true;
      return;
    }
    const wavBytes = media.wavBytes instanceof Uint8Array ? media.wavBytes : new Uint8Array(media.wavBytes);
    const actualWavHash = await sha256HexBytes(wavBytes);
    const actualVttHash = await sha256HexBytes(media.vttText || "");
    if (actualWavHash !== cutMeta.wavSha256 || actualVttHash !== cutMeta.vttSha256) {
      showStatus("The audio or captions have changed. Nothing was saved.", "err");
      activePort.postMessage({
        protocol: HANDOFF_PROTOCOL,
        challenge: activeChallenge,
        type: "studio_result",
        payload: { status: "refused", code: "MEDIA_HASH_MISMATCH", reason: `Hash mismatch on ${cutMeta.cutId}.` },
      });
      done = true;
      return;
    }
    // Check that zero private archive handle leaked into WAV bytes.
    const decoder = new TextDecoder("latin1");
    if (decoder.decode(wavBytes.subarray(0, Math.min(wavBytes.length, 4096))).includes("NR-4412")) {
      showStatus("The file contains a private archive ID. Nothing was saved.", "err");
      activePort.postMessage({
        protocol: HANDOFF_PROTOCOL,
        challenge: activeChallenge,
        type: "studio_result",
        payload: { status: "refused", code: "PRIVACY_VIOLATION", reason: "Private metadata detected in WAV header." },
      });
      done = true;
      return;
    }
    const durSec = typeof cutMeta.outputDurationMs === "number"
      ? Number((cutMeta.outputDurationMs / 1000).toFixed(2))
      : (typeof media.outputDurationSec === "number" ? Number(media.outputDurationSec.toFixed(2)) : 0);
    verifiedMedia.push({
      cutId: cutMeta.cutId,
      title: cutMeta.title,
      purpose: cutMeta.purpose,
      outputDurationSec: durSec,
      wavSha256: actualWavHash,
      vttSha256: actualVttHash,
      wavBytes,
      vttText: media.vttText,
    });
  }

  const stats = await ledger.getStats();
  const currentOwnerVersion = stats.versions[resource] ?? 0;

  const summaryCard = document.createElement("div");
  summaryCard.className = "cut-card";
  addLine(summaryCard, "Verified sender", expectedCaller);
  addLine(summaryCard, "Credit", publicPayload.attribution || STUDIO_CATALOG.attributionRequired);
  addLine(summaryCard, "Audio removed", `${((publicPayload.totalExcisedSamples || 0) / STUDIO_CATALOG.sampleRate).toFixed(2)} s across these edits`);
  if (expectedVersion !== currentOwnerVersion) {
    addLine(summaryCard, "Version changed", "Check the studio ledger before saving.");
  }
  bodyEl.append(summaryCard);

  for (const cut of verifiedMedia) {
    const cCard = document.createElement("div");
    cCard.className = "accepted-item";
    const h3 = document.createElement("h3");
    h3.textContent = `${cut.title} · ${cut.outputDurationSec} s`;
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.setAttribute("aria-label", cut.title);
    audio.src = URL.createObjectURL(new Blob([cut.wavBytes], { type: "audio/wav" }));
    const pre = document.createElement("pre");
    pre.className = "vtt-pre";
    pre.textContent = cut.vttText;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Audio and captions verified · View captions";
    details.append(summary, pre);
    cCard.append(h3, audio, details);
    bodyEl.append(cCard);
  }

  activeSession = {
    intentId,
    idempotencyKey,
    payloadDigest,
    resource,
    expectedVersion,
    publicPayload,
    verifiedMedia,
  };
  faultBox.hidden = false;
  actionsBar.hidden = false;
  confirmBtn.focus({ preventScroll: true });
}

confirmBtn?.addEventListener("click", async () => {
  if (!activeSession || done) return;
  confirmBtn.disabled = true;
  declineBtn.disabled = true;
  const injectDropReply = Boolean(dropToggle?.checked);
  const { intentId, idempotencyKey, payloadDigest, resource, expectedVersion, publicPayload, verifiedMedia } = activeSession;

  try {
    const res = await ledger.accept({
      intentId,
      idempotencyKey,
      payloadDigest,
      resource,
      expectedVersion,
      payload: publicPayload,
      injectDropReply,
    });
    if (res.status === "committed") {
      await saveMediaRecord({
        intentId,
        editionId: publicPayload.editionId,
        committedAt: res.receipt.committedAt,
        cuts: verifiedMedia,
      });
    }
    done = true;
    showStatus(
      res.status === "committed"
        ? "Edition saved. Returning the signed receipt to the Narrator Vault."
        : "The studio declined this save. Check the current edition in the studio ledger.",
      res.status === "committed" ? "ok" : "err",
    );
    activePort.postMessage({
      protocol: HANDOFF_PROTOCOL,
      challenge: activeChallenge,
      type: "studio_result",
      payload: res,
    });
  } catch (error) {
    if (error instanceof LostAcknowledgementError || error?.code === "LOST_ACK_AFTER_COMMIT") {
      // Save the media bytes locally too because the durable ledger commit SUCCEEDED before the simulated reply drop!
      await saveMediaRecord({
        intentId,
        editionId: publicPayload.editionId,
        committedAt: Date.now(),
        cuts: verifiedMedia,
      });
      done = true;
      showStatus(
        "Saved once. Reply withheld for this test. Reload the Narrator Vault and choose “Check studio status”.",
        "warn",
      );
      activePort.postMessage({
        protocol: HANDOFF_PROTOCOL,
        challenge: activeChallenge,
        type: "studio_drop_reply_simulated",
      });
      return;
    }
    showStatus("We couldn’t confirm the save. Check studio status in the Narrator Vault.", "err");
    activePort.postMessage({
      protocol: HANDOFF_PROTOCOL,
      challenge: activeChallenge,
      type: "studio_error",
      code: error?.code || "STUDIO_ERROR",
      message: error.message,
    });
  }
});

declineBtn?.addEventListener("click", async () => {
  if (!activeSession || done) return;
  confirmBtn.disabled = true;
  declineBtn.disabled = true;
  done = true;
  const closed = await ledger.closeAttempt({
    intentId: activeSession.intentId,
    idempotencyKey: activeSession.idempotencyKey,
    reason: "Producer declined cleared edition in top-level Studio window and requested a recut.",
  });
  showStatus("Edition declined. We’ve asked the narrator for a new cut.", "err");
  activePort.postMessage({
    protocol: HANDOFF_PROTOCOL,
    challenge: activeChallenge,
    type: "studio_result",
    payload: closed,
  });
});

window.addEventListener("message", (event) => {
  if (event.source !== window.opener) return;
  if (event.origin !== expectedCaller) return;
  const msg = event.data;
  if (!msg || typeof msg !== "object" || msg.protocol !== HANDOFF_PROTOCOL) return;

  if (msg.type === "caller_hello") {
    window.opener.postMessage({ protocol: HANDOFF_PROTOCOL, type: "studio_ready" }, expectedCaller);
    return;
  }

  if (msg.type === "caller_init" && event.ports?.[0]) {
    activePort = event.ports[0];
    activeChallenge = msg.challenge;
    activePort.start();
    if (msg.mode === "reconcile") {
      void handleReconcile(msg.envelope);
    } else if (msg.mode === "commit") {
      void handleCommitReview(msg.envelope);
    }
  }
});

if (window.opener) {
  window.opener.postMessage({ protocol: HANDOFF_PROTOCOL, type: "studio_ready" }, expectedCaller);
} else {
  titleEl.textContent = "No delivery to review";
  subtitleEl.textContent = "Start in the Narrator Vault and choose “Send to studio” to review your edits here.";
  showStatus("This window has no verified sender. Nothing was received or saved.", "warn");
}
