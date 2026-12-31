// SPDX-License-Identifier: Apache-2.0
// Sealed two-party top-level window handoff client for Site A -> Site B.
//
// Security & Spec properties:
//   - Zero sensitive data in URLs/query strings (opens fixed peerHandoffUrl).
//   - Exact origin + exact source window + fresh random nonce challenge before transferring
//     a dedicated MessagePort.
//   - Delivers ONLY cleared WAV bytes, remapped WebVTT captions, SHA-256 digests, minimal
//     purpose grant, and opaque idempotency/intent references. NEVER sends master audio,
//     private archive handle, or embargo rationale.
//   - Supports two cleanly separated modes:
//       1) "commit": Owner-confirmed acceptance in Site B's top-level window (may simulate
//          post-commit lost reply so oaw-write-witness proves reload-safe recovery).
//       2) "reconcile": Read-only status lookup in Site B's first-party IndexedDB.

export const HANDOFF_PROTOCOL = "ots-handoff/v1";

function randomHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Open Site B's top-level handoff window and execute an authenticated MessagePort exchange.
 * Must be invoked directly from a user gesture (click) so popup blockers allow the window.
 */
export function openSealedHandoff({
  handoffUrl,
  peerOrigin,
  mode, // "commit" | "reconcile"
  envelope,
  timeoutMs = 180000,
  signal = null,
}) {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Top-level sealed handoff requires a browser window."));
  }
  if (!["commit", "reconcile"].includes(mode)) {
    return Promise.reject(new Error(`Invalid handoff mode "${mode}".`));
  }

  const expectedOrigin = new URL(peerOrigin).origin;
  const targetUrl = new URL(handoffUrl);
  if (targetUrl.origin !== expectedOrigin) {
    return Promise.reject(new Error("Refused handoff: target URL origin does not match configured peer origin."));
  }

  const challenge = randomHex(16);
  const popup = window.open(
    targetUrl.href,
    `ots_studio_${mode}`,
    "popup=yes,width=780,height=840,noopener=no,noreferrer=no",
  );
  if (!popup) {
    const err = new Error("Browser blocked the Studio confirmation window. Please allow popups for this site and try again.");
    err.code = "POPUP_BLOCKED";
    return Promise.reject(err);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let port = null;
    let handshakeDone = false;

    const cleanup = () => {
      window.removeEventListener("message", onWindowMessage);
      clearInterval(closeWatcher);
      clearTimeout(deadlineTimer);
      signal?.removeEventListener("abort", onAbort);
      if (port) {
        try { port.close(); } catch { /* ignore */ }
      }
    };

    const fail = (message, code = "HANDOFF_FAILED") => {
      if (settled) return;
      settled = true;
      cleanup();
      const err = new Error(message);
      err.code = code;
      reject(err);
    };

    const succeed = (payload) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(payload);
    };

    const onAbort = () => {
      try { popup.close(); } catch { /* ignore */ }
      fail("Handoff cancelled by caller abort signal.", "ABORTED");
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    const deadlineTimer = setTimeout(() => {
      fail("Timed out waiting for Harborlight Studio response.", "HANDOFF_TIMEOUT");
    }, timeoutMs);

    // Watch if the visitor closes the studio window without replying.
    const closeWatcher = setInterval(() => {
      if (popup.closed && !settled) {
        fail(
          mode === "commit"
            ? "Studio window closed before sending an acknowledgement. Outcome is unknown — check studio status instead of retrying."
            : "Studio status window was closed before returning status.",
          mode === "commit" ? "WINDOW_CLOSED_UNKNOWN" : "RECONCILE_WINDOW_CLOSED",
        );
      }
    }, 350);

    const onWindowMessage = (event) => {
      if (event.source !== popup) return;
      if (event.origin !== expectedOrigin) return;
      const msg = event.data;
      if (!msg || typeof msg !== "object" || msg.protocol !== HANDOFF_PROTOCOL) return;

      if (msg.type === "studio_ready" && !handshakeDone) {
        handshakeDone = true;
        const channel = new MessageChannel();
        port = channel.port1;
        port.onmessage = (portEv) => {
          const reply = portEv.data;
          if (!reply || typeof reply !== "object" || reply.protocol !== HANDOFF_PROTOCOL) return;
          if (reply.challenge !== challenge) {
            fail("Handoff challenge mismatch from peer window.", "CHALLENGE_MISMATCH");
            return;
          }
          if (reply.type === "studio_drop_reply_simulated") {
            // Deliberate fault injection: Site B committed durably in IndexedDB and intentionally
            // withheld the acknowledgement to prove reload-safe recovery!
            fail(
              "Simulated fault: Studio committed to first-party IndexedDB, then lost the reply in transit. Outcome is UNKNOWN.",
              "LOST_ACK_AFTER_COMMIT",
            );
            return;
          }
          if (reply.type === "studio_result") {
            succeed(reply.payload);
            return;
          }
          if (reply.type === "studio_error") {
            fail(reply.message || "Studio reported an error.", reply.code || "STUDIO_ERROR");
          }
        };
        port.start();

        // Transfer port2 strictly to exact expectedOrigin with fresh challenge.
        popup.postMessage(
          {
            protocol: HANDOFF_PROTOCOL,
            type: "caller_init",
            mode,
            challenge,
            callerOrigin: window.location.origin,
            envelope,
          },
          expectedOrigin,
          [channel.port2],
        );
      }
    };

    window.addEventListener("message", onWindowMessage);

    // Also ping popup politely in case it loaded synchronously before listener attached.
    setTimeout(() => {
      if (!handshakeDone && !settled && !popup.closed) {
        try {
          popup.postMessage(
            { protocol: HANDOFF_PROTOCOL, type: "caller_hello", callerOrigin: window.location.origin },
            expectedOrigin,
          );
        } catch { /* ignore */ }
      }
    }, 250);
  });
}
