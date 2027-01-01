// SPDX-License-Identifier: Apache-2.0
// Use the deployed caller, publisher, MessageChannel, fixture, renderer and ledger.
// Node supplies the ledger's transactional memory backend. Stub only the browser UI.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { openSealedHandoff } from "../../site-a/js/handoff-client.js";
import { INTERVIEW_FIXTURE } from "../../site-a/js/interview-data.js";
import { parsePcm16MonoWav, redactCutPlan } from "../../site-a/js/pcm-redactor.js";
import { domainHash } from "../witness/oaw-write-witness.mjs";

export const pauseTrim = [
  { clipId: "first", startSample: 72000, endSample: 189600 },
  { clipId: "last", startSample: 304800, endSample: 384000 },
];

export async function deliveryEnvelope(plan) {
  const wav = readFileSync(new URL("../../site-a/media/school-vote-statement.wav", import.meta.url));
  const masterWav = parsePcm16MonoWav(wav);
  const mediaCuts = [];
  const cuts = [];
  for (const cutPlan of plan.cuts) {
    const { cutId, title, purpose, clips } = cutPlan;
    const rendered = await redactCutPlan({ masterWav, masterCues: INTERVIEW_FIXTURE.cues, cutPlan });
    assert.equal(rendered.ok, true);
    const { wavBytes, vttText, keptSamples, wavSha256, vttSha256 } = rendered;
    cuts.push({ cutId, title, purpose, clips, keptSamples, wavSha256, vttSha256 });
    mediaCuts.push({ cutId, wavBytes, vttText });
  }
  const publicPayload = {
    editionId: plan.editionId, studioRevision: plan.revision, termsVersion: plan.termsVersion,
    attribution: plan.attributionRequired, cuts, protectedQuotes: [{ startSample: 72000, endSample: 182156 }],
  };
  return {
    intentId: crypto.randomUUID(), idempotencyKey: crypto.randomUUID(), resource: plan.editionId, expectedVersion: 0,
    publicPayload, mediaCuts, payloadDigest: await domainHash("args/v1", [publicPayload]),
  };
}

export async function exchange(moduleUrl, config, envelope, { drop = false, reconcile = false, beforeOpen, beforeConfirm, readRevision } = {}) {
  const listeners = new Set();
  const urls = [];
  const nodes = new Map();
  const messages = [];
  const node = () => ({
    setAttribute() {}, scrollIntoView() {}, append() {}, replaceChildren() {},
    set src(url) { urls.push(url); },
    addEventListener(name, fn) { this[name] = fn; },
    focus() {
      beforeConfirm?.();
      queueMicrotask(() => this.click());
    },
  });
  globalThis.document = {
    createElement: node,
    querySelector(id) {
      if (!nodes.has(id)) nodes.set(id, node());
      return nodes.get(id);
    },
  };
  document.querySelector("#inject-drop-reply").checked = drop;
  const dispatch = event => listeners.forEach(listener => listener(event));
  const popup = {
    postMessage(data, origin, ports) {
      assert.equal(origin, config.selfOrigin);
      messages.push(data);
      // A wrong origin or foreign sender cannot take over the first MessagePort.
      const forbidden = { start: () => assert.fail("untrusted port accepted") };
      dispatch({ origin: "https://wrong.invalid", source: window.opener, data, ports: [forbidden] });
      dispatch({ origin: config.callerOrigin, source: {}, data, ports: [forbidden] });
      dispatch({ origin: config.callerOrigin, source: window.opener, data: structuredClone(data), ports });
    },
  };
  const storage = new Map();
  const hash = readRevision ? "#revision" : "";
  const handoffUrl = config.selfBaseUrl + "/handoff.html" + hash;
  let close;
  const closed = new Promise(resolve => { close = resolve; });
  globalThis.window = {
    name: "ots_popup",
    close,
    location: { origin: config.callerOrigin, hash },
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    open(url) {
      assert.equal(url, handoffUrl);
      return popup;
    },
    opener: {
      postMessage(data, origin) {
        assert.equal(origin, config.callerOrigin);
        dispatch({ origin: config.selfOrigin, source: popup, data });
      },
    },
    addEventListener(type, listener) { if (type === "message") listeners.add(listener); },
    removeEventListener(type, listener) { listeners.delete(listener); },
  };
  try {
    beforeOpen?.();
    const { intentId, idempotencyKey } = envelope ?? {};
    const pending = readRevision ? readRevision() : openSealedHandoff({
      handoffUrl, peerOrigin: config.selfOrigin, timeoutMs: 5000,
      mode: reconcile ? "reconcile" : "commit",
      envelope: reconcile ? { intentId, idempotencyKey } : envelope,
    });
    const [reply] = await Promise.all([pending, import(moduleUrl.href + "?window=" + crypto.randomUUID())]);
    assert.equal(window.name, "");
    if (readRevision) {
      await closed;
      assert.equal(messages.length, 0, "the public revision check passes no delivery or port");
      return reply;
    }
    assert.equal(messages.length, 1);
    assert.ok(messages[0].challenge);
    return reply;
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
    delete globalThis.document;
    delete globalThis.window;
  }
}
