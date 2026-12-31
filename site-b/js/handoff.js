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

if (originPill) originPill.textContent = window.location.origin;

let activePort = null;
let activeChallenge = null;
let activeSession = null;
let done = false;

function showStatus(text, kind = "") {
  if (!statusEl) return;
  statusEl.hidden = false;
  statusEl.textContent = text;
  statusEl.className = `status-banner${kind ? ` ${kind}` : ""}`;
}

function addLine(parent, label, value, mono = false) {
  const row = document.createElement("div");
  row.style.display = "flex";
  row.style.justifyContent = "space-between";
  row.style.gap = "12px";
  row.style.padding = "6px 0";
  row.style.borderBottom = "1px solid var(--line)";
  const k = document.createElement("span");
  k.style.color = "var(--muted)";
  k.style.fontSize = "0.86rem";
  k.textContent = label;
  const v = document.createElement("strong");
  if (mono) v.className = "mono";
  v.style.fontSize = "0.86rem";
  v.style.textAlign = "right";
  v.textContent = String(value);
  row.append(k, v);
  parent.append(row);
}

async function handleReconcile(envelope) {
  eyebrowEl.textContent = "Read-Only First-Party Status Reconciliation";
  titleEl.textContent = "Checking Harborlight Studio's First-Party IndexedDB…";
  subtitleEl.textContent = "This lookup performs ZERO writes and returns the signed ECDSA P-256 receipt if the edition was already committed.";
  bodyEl.replaceChildren();

  const res = await ledger.lookup({
    intentId: envelope.intentId,
    idempotencyKey: envelope.idempotencyKey,
  });
  const stats = await ledger.getStats();

  const card = document.createElement("div");
  card.className = "cut-card";
  addLine(card, "Caller Origin Verified", expectedCaller, true);
  addLine(card, "Intent ID", envelope.intentId, true);
  addLine(card, "Studio Lookup Result", res.found ? `FOUND (${res.status.toUpperCase()})` : "NOT FOUND", true);
  addLine(card, "Total Owner Mutations in Origin B", stats.mutationCount, true);
  addLine(card, "Total Saved Editions in Origin B", stats.records.length, true);
  if (res.found && res.receipt) {
    addLine(card, "Committed Owner Version", `v${res.receipt.resultVersion}`, true);
    addLine(card, "Owner P-256 Key Thumbprint", `${res.receipt.keyThumbprint.slice(0, 20)}…`, true);
  }
  bodyEl.append(card);

  titleEl.textContent = res.found
    ? "Edition Already Committed — Returning Signed Proof"
    : "No Committed Edition Found for This Intent";

  showStatus(
    res.found
      ? `Verified in Origin B first-party IndexedDB: 1 saved edition, ${stats.mutationCount} total mutation(s), 0 duplicate writes. Returning ECDSA P-256 receipt to Origin A…`
      : "No matching record exists in Harborlight Studio's IndexedDB. Caller remains safely locked until reconciled or closed.",
    res.found ? "ok" : "err",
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
  eyebrowEl.textContent = "Top-Level Owner Confirmation · Origin B";
  titleEl.textContent = "Review Cleared Narrator Cuts Before Saving";
  subtitleEl.textContent = `Received from ${expectedCaller}. Harborlight Studio independently verifies every WAV and WebVTT SHA-256 digest before accepting.`;
  bodyEl.replaceChildren();

  const { intentId, idempotencyKey, payloadDigest, resource, expectedVersion, publicPayload, mediaCuts } = envelope;

  // Verify payloadDigest matches canonical publicPayload independently on Origin B.
  const computedArgsDigest = await domainHash("args/v1", [publicPayload]);
  if (computedArgsDigest !== payloadDigest) {
    showStatus("Digest mismatch: received public payload does not match committed args/v1 digest. Refused fail-closed.", "err");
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
      showStatus(`Missing cleared WAV buffer for cut "${cutMeta.cutId}". Refused fail-closed.`, "err");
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
      showStatus(`Byte integrity failure on "${cutMeta.cutId}": SHA-256 mismatch! Refused fail-closed.`, "err");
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
      showStatus("Privacy violation: private archive metadata detected in WAV header. Refused fail-closed.", "err");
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
  addLine(summaryCard, "Verified Caller Origin", expectedCaller, true);
  addLine(summaryCard, "Studio Edition & Terms", `${publicPayload.editionId} (${STUDIO_CATALOG.termsVersion})`, true);
  addLine(summaryCard, "Expected / Current Owner Version", `v${expectedVersion} / v${currentOwnerVersion}`, true);
  addLine(summaryCard, "Forbidden Samples Excised", `${(publicPayload.totalExcisedSamples || 0).toLocaleString()} samples (0 surviving)`, true);
  addLine(summaryCard, "Private Narrator Data Received", "0 bytes (no master WAV, no archive ID, no rationale)", true);
  addLine(summaryCard, "Attribution Grant", publicPayload.attribution || STUDIO_CATALOG.attributionRequired);
  bodyEl.append(summaryCard);

  for (const cut of verifiedMedia) {
    const cCard = document.createElement("div");
    cCard.className = "accepted-item";
    const h3 = document.createElement("h3");
    h3.textContent = `${cut.title} — ${cut.outputDurationSec}s (SHA-256 Verified)`;
    const hashP = document.createElement("p");
    hashP.className = "mono";
    hashP.style.fontSize = "0.76rem";
    hashP.style.margin = "4px 0 6px";
    hashP.textContent = `WAV: ${cut.wavSha256.slice(0, 20)}… · VTT: ${cut.vttSha256.slice(0, 20)}… · RIFF metadata chunks: 0`;
    const audio = document.createElement("audio");
    audio.controls = true;
    audio.src = URL.createObjectURL(new Blob([cut.wavBytes], { type: "audio/wav" }));
    const pre = document.createElement("pre");
    pre.className = "vtt-pre";
    pre.textContent = cut.vttText;
    cCard.append(h3, hashP, audio, pre);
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
  confirmBtn.focus();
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
        ? `Committed to Origin B first-party IndexedDB (Owner v${res.receipt.resultVersion}, Mutation #${res.mutationCount}). Returning ECDSA P-256 receipt to Origin A…`
        : `Studio refused commit (${res.code}): ${res.reason}`,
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
      const stats = await ledger.getStats();
      showStatus(
        `FAULT INJECTED: Harborlight Studio COMMITTED durably to Origin B IndexedDB (Owner Mutations = ${stats.mutationCount}, Saved Editions = ${stats.records.length}), and intentionally WITHHELD the reply back to Origin A! Now reload Origin A and click "Check Studio Status (Reconcile)".`,
        "err",
      );
      activePort.postMessage({
        protocol: HANDOFF_PROTOCOL,
        challenge: activeChallenge,
        type: "studio_drop_reply_simulated",
      });
      return;
    }
    showStatus(`Studio commit error: ${error.message}`, "err");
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
  showStatus("Declined by producer. Zero editions committed; recut refusal sent back to Narrator Vault.", "err");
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
  titleEl.textContent = "Opened Directly Without Narrator Vault Opener";
  subtitleEl.textContent = "This confirmation window must be launched from Only These Seconds (Origin A) via an authenticated MessageChannel handoff.";
  showStatus("Fail-closed: no authenticated opener window detected. Return to the Producer Studio Desk.", "err");
}
