// SPDX-License-Identifier: Apache-2.0
import { SITE_CONFIG as cfg } from "./config.js";
import { INTERVIEW_FIXTURE as fixture, FALLBACK_PRODUCER_CUTS, FALLBACK_SYNDICATE_CUTS } from "./interview-data.js";
import { SAMPLE_RATE, parsePcm16MonoWav, encodePcm16MonoWav, validateCutPlan, redactCutPlan, verifyProtectedQuotes,
  computeWaveformPeaks, subtractForbiddenIntervals, sha256BytesHex } from "./pcm-redactor.js";
import { LocalEditor, recordingPlans } from "./byo-audio.js";
import { ListeningTour, buildListeningPair, drawWave, durationLabel } from "./tour.js";
import { HANDOFF_PROTOCOL, openSealedHandoff } from "./handoff-client.js";
import { createWitness, domainHash, verifyOwnerSignature } from "../witness/oaw-write-witness.mjs";
import { readPublicTerms } from "../bridge/bridge-actions.js";

const peers = {
  harborlight: {
    id: "radio", label: "Harborlight Radio", preview: FALLBACK_PRODUCER_CUTS,
    origin: cfg.peerOrigin, network: cfg.peerNetworkUrl, handoff: cfg.peerHandoffUrl,
    bridge: cfg.peerPageUrl + "bridge/action-bridge.html", action: "get_cut_plan",
  },
  northquay: {
    id: "podcast", label: "Northquay Podcast", preview: FALLBACK_SYNDICATE_CUTS,
    origin: cfg.syndicateOrigin, network: cfg.syndicateNetworkUrl, handoff: cfg.syndicateHandoffUrl,
    bridge: cfg.syndicatePageUrl + "bridge/action-bridge.html", action: "get_syndicate_plan",
  },
};
const targets = Object.keys(peers);
const cutline = {
  label: "Cutline", action: "suggest_trims",
  network: cfg.cutlineNetworkUrl ?? "https://creator-studio-pi-three.vercel.app/cutline_studio",
  bridge: cfg.cutlineBridgeUrl ?? "https://creator-studio-pi-three.vercel.app/bridge/action-bridge.html",
};
export const CUTLINE_PAYLOAD = Object.freeze({
  duration_seconds: 8.0, lines: Object.freeze([
    Object.freeze({ start: 1.5, end: 3.8 }), Object.freeze({ start: 6.5, end: 7.75 }),
  ]),
});
const localTrims = [{ start: 0, end: 1.5 }, { start: 3.95, end: 6.35 }];
const bounds = ({ startSample, endSample }) => ({ startSample, endSample });
const overlaps = (a, b) => a.startSample < b.endSample && a.endSample > b.startSample;
const byId = id => globalThis.document?.getElementById?.(id);
const setText = (id, value) => { const el = byId(id); if (el) el.textContent = value; };
const setDisabled = (id, value) => { const el = byId(id); if (el) el.disabled = Boolean(value); };
const element = (name, text, className = "") => {
  const node = document.createElement(name);
  node.textContent = text;
  node.className = className;
  return node;
};
const refuse = reason => ({ ok: false, reason });
const privateRecording = refuse("Personal recordings are only available in the local editor.");
const draftKey = "ots-vault-v4";
const quote = fixture.cues[0];
const word = { startSample: quote.notStartSample, endSample: quote.notEndSample };
const trimmedClips = spans => spans.map((s, i) => ({ clipId: "kept-" + i, ...bounds(s) }));

/** Convert only whole-sample, disjoint, ordered silence ranges to a local EDL.
 * Ignore peer prose and duration claims. Both lines stay off limits even if
 * the contributor later relaxes the keep-whole setting. */
export function validateCutlineTrims(trims, protectedQuotes = []) {
  if (!Array.isArray(trims) || !trims.length || trims.length > 32) return refuse("No usable pause ranges.");
  const forbidden = [];
  for (const trim of trims) {
    const { start, end } = trim ?? {};
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > fixture.durationSec ||
        start >= end || Object.keys(trim).some(k => !["start", "end", "seconds", "reason"].includes(k))) {
      return refuse("Invalid pause range.");
    }
    const startSample = Math.round(start * SAMPLE_RATE), endSample = Math.round(end * SAMPLE_RATE);
    if (Math.abs(start * SAMPLE_RATE - startSample) > 1e-7 || Math.abs(end * SAMPLE_RATE - endSample) > 1e-7 ||
        startSample >= endSample || startSample < (forbidden.at(-1)?.endSample ?? 0)) {
      return refuse("Pause ranges overlap, are out of order or cross sample boundaries.");
    }
    const range = { startSample, endSample };
    if ([...fixture.cues, ...protectedQuotes].some(span => overlaps(span, range)) ||
        CUTLINE_PAYLOAD.lines.some(line => line.start < end && start < line.end)) {
      return refuse("A suggested trim touches speech. No audio was changed.");
    }
    forbidden.push(range);
  }
  const clips = trimmedClips(subtractForbiddenIntervals(0, fixture.totalSamples, forbidden).keptSpans);
  const keptSamples = clips.reduce((sum, c) => sum + c.endSample - c.startSample, 0);
  if (keptSamples !== 196800) return refuse("The pause edit did not produce the expected 4.10 seconds.");
  return { ok: true, clips, keptSamples };
}

// Only accept the agreed V4 edition, terms and complete set of purposes.
// Copy numeric placements, never peer text or arbitrary fields, into a release.
function vettedPlan(target, plan) {
  const base = peers[target].preview;
  const revisions = target === "northquay" ? [2, 3] : [4];
  const expected = [...base.cuts];
  if (plan?.revision === 3) expected.push({ cutId: "social_headline", title: "Social headline",
    purpose: "social_headline", sampleRate: SAMPLE_RATE, minDurationSec: 3, maxDurationSec: 4.5 });
  if (plan?.ok !== true || !revisions.includes(plan.revision) || plan.editionId !== base.editionId ||
      plan.sampleRate !== SAMPLE_RATE || plan.termsVersion !== base.termsVersion ||
      plan.attributionRequired !== base.attributionRequired || !Array.isArray(plan.cuts) ||
      plan.cuts.length !== expected.length) throw new Error("Unexpected edition or terms.");
  const cuts = expected.map(slot => {
    const cut = plan.cuts.find(c => c?.cutId === slot.cutId);
    if (!cut || cut.revision !== plan.revision || cut.minDurationSec !== slot.minDurationSec ||
        cut.maxDurationSec !== slot.maxDurationSec || cut.clips?.length > 64 ||
        !validateCutPlan(cut, { sourceSampleCount: fixture.totalSamples, allowedPurposes: [slot.purpose] }).ok) {
      throw new Error("Invalid clip or unsupported processing.");
    }
    return { ...slot, revision: plan.revision, clips: trimmedClips(cut.clips) };
  });
  return { ...base, revision: plan.revision, cuts, source: "live_peer_bridge" };
}

async function checkCut(masterWav, masterCues, cutPlan, withdrawnIntervals, protectedQuotes, allowedPurposes) {
  const input = { masterWav, masterCues, cutPlan, withdrawnIntervals, protectedQuotes, allowedPurposes };
  const result = await redactCutPlan(input);
  if (!result.ok) throw new Error("Invalid cut plan.");
  const check = verifyProtectedQuotes({ ...input, redactionResult: result });
  const ready = check.ok && result.durationConstraintMet && !result.survivingForbiddenSamples &&
    !result.metadataChunksPresent && result.keptSamples > 0;
  const pieces = result.outputSegments.map(s => ({ startSample: s.sourceStartSample, endSample: s.sourceEndSample }));
  const missingWord = masterCues === fixture.cues && pieces.some(s => overlaps(s, quote)) &&
    !pieces.some(s => overlaps(s, word));
  let reason = check.verdict === "omitted" ? "Protected sentence omitted." :
    protectedQuotes.length ? "Sentence intact." : "No protected sentences.";
  if (!result.keptSamples) reason = "No audio remains.";
  else if (!result.durationConstraintMet) reason = "Outside the " + cutPlan.minDurationSec + "–" + cutPlan.maxDurationSec + " second slot.";
  if (!check.ok) reason = missingWord ? 'The word "not" is missing.' : check.reason;
  else if (missingWord && ready) reason = 'Protection off. The word "not" is missing.';
  return { ...result, check, ready, reason, clips: pieces, missingWord };
}

// Reuse the local file picker, decoder, caption parser, drag selection and cue
// controls. The same verification gates downloads for arbitrary selected spans.
class CheckedLocalEditor extends LocalEditor {
  async rebuild() {
    const { masterWav } = this.recording;
    const spans = [...this.spans.values()], quotes = [...this.protectedSpans.values()];
    const plans = this.plans = recordingPlans(masterWav.sampleCount, this.cues, spans);
    this.page.stopPreview();
    this.page.drawMasterWaveform();
    this.renderCues();
    this.page.renderDerivativeCuts(null);
    try {
      const cuts = await Promise.all(plans.map(plan => checkCut(masterWav, this.cues, plan, spans, quotes)));
      if (this.plans !== plans) return;
      this.page.renderDerivativeCuts({ cuts });
      const blocked = cuts.some(c => !c.ready);
      this.page.setFeedback(blocked ? "A local cut failed verification. Review the marked spans before downloading." :
        "Local only · " + durationLabel(cuts[0].excisedSamples / SAMPLE_RATE) + " cut out · No uploads.",
      blocked ? "warn" : "ok");
    } catch {
      if (this.plans === plans) this.page.setFeedback("Couldn’t verify this recording. Downloads are disabled.", "err");
    }
  }
}

export class VaultPage {
  constructor({ handoff = openSealedHandoff, memoryScope, namespace = "only-these-seconds-v4" } = {}) {
    this.handoff = handoff;
    this.storage = { memoryScope, namespace };
    this.version = 0;
    this.withdrawals = new Set();
    this.protections = new Set(fixture.cues.filter(c => c.defaultProtected).map(c => c.id));
    this.plans = { harborlight: peers.harborlight.preview, northquay: peers.northquay.preview };
    this.results = {};
    this.seals = {};
    this.pending = new Set();
    this.urls = new Map();
    this.checkNumber = 0;
  }

  get protectedQuotes() { return fixture.cues.filter(c => this.protections.has(c.id)); }
  get withdrawnIntervals() { return fixture.cues.filter(c => this.withdrawals.has(c.id)).map(bounds); }
  getPublicTerms() { return readPublicTerms(); }

  ensureMasterLoaded() {
    return this.loading ??= this.loadMaster();
  }

  async loadMaster() {
    const url = new URL("../" + fixture.mediaPath, import.meta.url);
    let bytes;
    if (url.protocol === "file:" && typeof process !== "undefined" && process.versions?.node) {
      bytes = await (await import("node:fs/promises")).readFile(url);
    } else {
      const response = await fetch(url);
      if (!response.ok) throw new Error("The school vote recording is unavailable.");
      bytes = await response.arrayBuffer();
    }
    this.masterWav = parsePcm16MonoWav(bytes);
    if (this.masterWav.sampleCount !== fixture.totalSamples) throw new Error("The recording length changed.");
    this.masterPeaks = computeWaveformPeaks(this.masterWav.samples, 280);
    if (typeof document !== "undefined") {
      this.masterUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
      const audio = byId("master-audio-player");
      if (audio) audio.src = this.masterUrl;
      this.restoreDraft();
    }
    this.pair = await buildListeningPair(this.masterWav);
    await this.recomputeRedactions();
    return this.masterWav;
  }

  // Only public draft choices, never source audio, BYO state, private fields or write locks.
  saveDraft() {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(draftKey, JSON.stringify({
        version: this.version, withdrawn: [...this.withdrawals], protected: [...this.protections],
        keepPreview: this.keepPreview, repair: this.repair, headline: this.headline,
        stalePodcast: this.stalePodcast,
        podcast: this.plans.northquay.revision === 3 ? this.plans.northquay : undefined,
      }));
    } catch { this.warnDraft("Draft saving is unavailable. Download your cleared clips before leaving."); }
  }

  warnDraft(message) {
    const warning = byId("draft-warning");
    if (warning) { warning.hidden = false; warning.textContent = message; }
  }

  restoreDraft() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(draftKey));
      if (!saved) return;
      const valid = list => Array.isArray(list) && list.every(id => fixture.cues.some(c => c.id === id));
      if (!valid(saved.withdrawn) || !valid(saved.protected) ||
          !Number.isSafeInteger(saved.version) || saved.version < 0) throw new Error();
      const podcast = saved.podcast ? vettedPlan("northquay", saved.podcast) : null;
      this.version = saved.version;
      this.withdrawals = new Set(saved.withdrawn);
      this.protections = new Set(saved.protected);
      this.keepPreview = saved.keepPreview === true;
      if (podcast) this.plans.northquay = { ...podcast, source: "saved_preview" };
      if (saved.repair && validateCutlineTrims(saved.repair.trims).ok) {
        this.repair = { source: /Cutline$/.test(saved.repair.source) ? "Saved Cutline" : "Saved local",
          trims: saved.repair.trims.map(({ start, end }) => ({ start, end })) };
      }
      this.headline = saved.headline === true && Boolean(podcast);
      this.stalePodcast = saved.stalePodcast === true;
    } catch { this.warnDraft("Couldn’t restore the last draft. Review the sentence choices before sending."); }
  }

  async resetEdits() {
    if (this.localEditor?.active) return this.localEditor.reset();
    this.withdrawals.clear();
    this.protections = new Set(fixture.cues.filter(c => c.defaultProtected).map(c => c.id));
    this.keepPreview = this.repair = this.headline = this.offerLocal = false;
    this.cutlineNote = "";
    await this.changed();
    this.setFeedback("Sentence choices reset. Publisher revisions and delivery receipts are unchanged.", "ok");
  }

  async evaluate(target, withdrawn = this.withdrawnIntervals, protectedQuotes = this.protectedQuotes) {
    const cuts = await Promise.all(this.plans[target].cuts.map(plan => {
      const trims = plan.cutId === "radio_bulletin" ? this.repair?.trims :
        plan.cutId === "social_headline" && this.headline ? localTrims : null;
      if (trims) {
        const validated = validateCutlineTrims(trims, protectedQuotes);
        if (!validated.ok) throw new Error(validated.reason);
        plan = { ...plan, clips: validated.clips };
      }
      return checkCut(this.masterWav, fixture.cues, plan, withdrawn, protectedQuotes, fixture.allowedPurposes);
    }));
    return { cuts, ready: cuts.every(c => c.ready) && !(target === "northquay" && this.stalePodcast) };
  }

  async recomputeRedactions() {
    const serial = ++this.checkNumber;
    this.checking = true;
    byId("publishers-grid")?.setAttribute("aria-busy", "true");
    if (!this.localEditor?.active) {
      // A pending rebuild invalidates the previous downloads immediately.
      for (const { id } of Object.values(peers)) {
        for (const ext of ["wav", "vtt"]) byId(id + "-download-" + ext)?.removeAttribute("href");
      }
    }
    this.syncWitnessUi();
    try {
      const results = await Promise.all(targets.map(t => this.evaluate(t)));
      if (serial === this.checkNumber) this.results = Object.fromEntries(targets.map((t, i) => [t, results[i]]));
    } catch (error) {
      if (serial === this.checkNumber) this.results = {};
      throw error;
    } finally {
      if (serial === this.checkNumber) {
        this.checking = false;
        byId("publishers-grid")?.setAttribute("aria-busy", "false");
        this.renderAll();
      }
    }
  }

  async changed(affected = targets) {
    this.version++;
    for (const t of affected) delete this.seals[t];
    this.saveDraft();
    await this.recomputeRedactions();
  }

  describeCuts(result) {
    return result?.cuts.map(c => ({
      cutId: c.cutId, purpose: c.purpose, ready: c.ready, reason: c.reason, verdict: c.check.verdict,
      keptSamples: c.keptSamples, outputDurationSec: c.outputDurationSec, excisedSamples: c.excisedSamples,
      survivingForbiddenSamples: c.survivingForbiddenSamples, durationConstraintMet: c.durationConstraintMet,
    })) ?? [];
  }

  getState() {
    if (this.localEditor?.active) return privateRecording;
    const publishers = {};
    for (const target of targets) {
      const plan = this.plans[target];
      publishers[target] = {
        revision: plan.revision, source: plan.source, name: peers[target].label,
        network: peers[target].network, ready: !this.checking && !!this.results[target]?.ready,
        cuts: this.describeCuts(this.results[target]), sealed: !!this.seals[target],
        delivery: this.intents(target)[0]?.state ?? "not_sent",
      };
    }
    return { ok: true, version: this.version, publishers, radioRepair: this.repair?.source ?? null,
      cues: fixture.cues.map(c => ({
        id: c.id, ...bounds(c), protected: this.protections.has(c.id), withdrawn: this.withdrawals.has(c.id),
        textRedacted: this.withdrawals.has(c.id), text: this.withdrawals.has(c.id) ? "[Withdrawn]" : c.text,
      })) };
  }

  async previewWithdrawal({ cueId } = {}) {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    const cue = fixture.cues.find(c => c.id === cueId);
    if (!cue) return refuse("Unknown sentence.");
    const publishers = {};
    for (const target of targets) {
      publishers[target] = this.describeCuts(await this.evaluate(target, [...this.withdrawnIntervals, bounds(cue)]));
    }
    return { ok: true, dryRun: true, cueId, publishers };
  }

  async setSentenceWithdrawal({ cueId, withdrawn } = {}) {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    if (!fixture.cues.some(c => c.id === cueId) || typeof withdrawn !== "boolean") return refuse("Invalid sentence choice.");
    if (withdrawn) this.withdrawals.add(cueId);
    else this.withdrawals.delete(cueId);
    // Keep the prior integrity preference when restoring a withdrawn sentence.
    await this.changed();
    this.setFeedback(withdrawn ? "Cut out of every placement and caption." : "Sentence restored. Both editors rechecked.", "ok");
    return this.getState();
  }

  async setSentenceProtection({ cueId, protected: keep } = {}) {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    if (!fixture.cues.some(c => c.id === cueId) || typeof keep !== "boolean") return refuse("Invalid sentence choice.");
    if (keep) {
      this.protections.add(cueId);
      this.withdrawals.delete(cueId);
    } else this.protections.delete(cueId);
    if (cueId === quote.id) this.keepPreview = keep;
    await this.changed();
    this.setFeedback(keep ? "Keep whole or leave out. Both edits were checked again." : "Protection removed for this sentence.", keep ? "ok" : "warn");
    return this.getState();
  }

  openConsentDialog({ title, purpose, destination, payload, approve }) {
    if (!globalThis.document?.body) return Promise.resolve(false);
    return new Promise(resolve => {
      const dialog = element("dialog", "", "assistant-review");
      const heading = element("h2", title);
      heading.id = "consent-title";
      heading.tabIndex = -1;
      dialog.setAttribute("aria-labelledby", heading.id);
      const list = element("dl", "");
      list.append(element("dt", "Destination"), element("dd", destination));
      if (payload) list.append(element("dt", "Request"), element("dd", payload));
      list.append(element("dt", "Stays here"), element("dd", "Source file, private notes and personal recordings"));
      const yes = element("button", approve, "btn");
      const no = element("button", "Decline", "assistant-decline");
      yes.onclick = () => dialog.close("approve");
      no.onclick = () => dialog.close("decline");
      dialog.onclose = () => { dialog.remove(); resolve(dialog.returnValue === "approve"); };
      dialog.append(heading, element("p", purpose), list, yes, no);
      document.body.append(dialog);
      dialog.showModal();
      heading.focus();
    });
  }

  attachCustomsGuard(guard) {
    this.customsGuard = guard;
    setText("customs-guard-pill", "Agent Customs · Strict checks on");
  }

  observe(data) {
    this.witness?.recordObservation(data).catch(() => this.warnDraft("Couldn’t save this activity entry."));
  }

  async readBridge(peer, args) {
    // Never downgrade a guard rejection to a direct call. A page without the
    // assistant can still request a fixed, read-only action by explicit consent.
    await globalThis.window?.__otsCustomsReady;
    if (this.localEditor?.active) throw new Error("Local only.");
    const { ActionBridgeClient } = await import("../runtime/action-transport.js");
    const controller = new AbortController();
    const { signal } = controller;
    const timeout = setTimeout(() => controller.abort(), 25000);
    let client;
    try {
      let reply;
      const allowed = catalog => Array.isArray(catalog) && catalog.some(a =>
        a.name === peer.action && a.effect === "read" && a.availability === "bridge");
      if (this.customsGuard) {
        const session = await this.customsGuard.openPartner(peer.network, { ActionBridgeClient, signal });
        if (session.network !== peer.network || session.bridge !== peer.bridge || !allowed(session.actions)) {
          throw new Error("Unexpected partner or action.");
        }
        reply = await session.call(peer.action, args, { slyData: {}, signal });
      } else {
        client = new ActionBridgeClient(peer.bridge, peer.label);
        signal.addEventListener("abort", () => client.dispose(), { once: true });
        await client.connect(false, signal);
        if (!allowed(await client.request("catalog"))) throw new Error("No matching read-only action.");
        reply = await client.request("execute", { name: peer.action, args, requestId: crypto.randomUUID(), slyData: {} });
      }
      this.observe({ kind: "partner_read", contacted: true, contactedOrigin: new URL(peer.bridge).origin,
        consent: "approved", action: peer.action, guarded: Boolean(this.customsGuard) });
      return reply;
    } finally {
      clearTimeout(timeout);
      client?.dispose();
    }
  }

  async checkPublishers() {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    const consent = await this.openConsentDialog({
      title: "Check both editors?", purpose: "Request their public edit plans. Your browser checks the sound and captions here. No words or audio go out.",
      destination: peers.harborlight.origin + " and " + peers.northquay.origin,
      payload: JSON.stringify({ edition: "all" }), approve: "Check both editors",
    });
    if (!consent) return this.declined();
    const version = this.version;
    const reads = await Promise.allSettled(targets.map(async t => {
      const plan = await this.readBridge(peers[t], { edition: "all" });
      // A partitioned iframe may report the default after a first-party
      // Rev 3 read. Do not silently downgrade a known newer revision.
      if (t === "northquay" && plan?.revisionSource === "published_default" &&
          (this.plans[t].revision === 3 || this.stalePodcast)) {
        throw new Error("Refresh first-party revision.");
      }
      return vettedPlan(t, plan);
    }));
    if (version !== this.version || this.localEditor?.active) return refuse("The draft changed during the check.");
    const updated = [], failed = [];
    for (const [i, r] of reads.entries()) {
      const t = targets[i];
      if (r.status === "rejected") {
        failed.push(peers[t].label);
        this.plans[t] = { ...this.plans[t], source: "saved_preview" };
        continue;
      }
      if (t === "northquay") this.stalePodcast = false;
      if (this.plans[t].revision !== r.value.revision) this.headline = false;
      this.plans[t] = r.value;
      updated.push(t);
    }
    if (updated.length) await this.changed(updated);
    else this.renderAll();
    const message = failed.length ? "Couldn’t verify " + failed.join(" or ") + ". Its previous preview is unchanged." :
      "Both plans checked. Use Refresh live revision to check Northquay in its own window.";
    this.setFeedback(message, failed.length ? "warn" : "ok");
    return { ok: !failed.length, reason: message, publishers: this.getState().publishers };
  }

  // Storage partitioning can hide an editor's first-party revision from the
  // bridge. This explicit, read-only popup accepts only that window's reply.
  readPodcastWindow() {
    return new Promise((resolve, reject) => {
      const peer = peers.northquay;
      const popup = window.open(peer.handoff + "#revision", "_blank", "popup,width=600,height=480");
      if (!popup) return reject(new Error("Popup blocked."));
      const cleanup = () => { clearTimeout(deadline); window.removeEventListener("message", receive); };
      const receive = event => {
        if (event.origin !== peer.origin || event.source !== popup ||
            event.data?.protocol !== HANDOFF_PROTOCOL || event.data?.type !== "syndicate_plan") return;
        cleanup();
        resolve(event.data.plan);
      };
      const deadline = setTimeout(() => { cleanup(); reject(new Error("Revision check timed out.")); }, 15000);
      window.addEventListener("message", receive);
    });
  }

  async refreshPodcast() {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    if (!await this.openConsentDialog({ title: "Check Northquay’s current revision?",
      purpose: "Open Northquay in a separate window to read its current plan. No recording or captions are sent.",
      destination: peers.northquay.origin, approve: "Open revision check" })) return this.declined();
    const version = this.version;
    try {
      const plan = vettedPlan("northquay", await this.readPodcastWindow());
      if (this.localEditor?.active || this.version !== version) return refuse("The draft changed during the check.");
      this.plans.northquay = { ...plan, source: "live_first_party" };
      this.stalePodcast = false;
      this.headline = false;
      await this.changed(["northquay"]);
      this.setFeedback("Northquay confirmed Rev " + plan.revision + ". All requested cuts checked.", "ok");
      return { ok: true, ...this.getState().publishers.northquay };
    } catch {
      const reason = "Couldn’t check Northquay. Allow its revision window and try again.";
      this.setFeedback(reason, "err");
      return refuse(reason);
    }
  }

  declined() {
    const reason = "Request declined. No editor or partner was contacted.";
    this.observe({ kind: "consent_declined", contacted: false, consent: "denied" });
    this.setFeedback(reason, "warn");
    return { ...refuse(reason), declined: true };
  }

  async askCutline() {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    const consent = await this.openConsentDialog({
      title: "Ask Cutline to trim pauses?", destination: cutline.bridge,
      purpose: "Only these times go to Cutline. No words, audio or caption files. We’ll check every suggested gap here.",
      payload: JSON.stringify(CUTLINE_PAYLOAD), approve: "Send timings only",
    });
    if (!consent) return this.declined();
    const version = this.version;
    setText("cutline-status-note", "Waiting for Cutline’s suggested pauses…");
    let reply;
    try { reply = await this.readBridge(cutline, CUTLINE_PAYLOAD); }
    catch { return this.offerFallback("Cutline couldn’t be reached or verified."); }
    if (this.localEditor?.active || this.version !== version) return this.offerFallback("The draft changed. Suggestions discarded.");
    const trims = Array.isArray(reply) ? reply : reply?.ok === true ? reply.trims : null;
    return this.applyPauseTrims(trims ?? null, "Cutline");
  }

  offerFallback(reason) {
    this.offerLocal = true;
    this.cutlineNote = reason + " No new trim was applied. You can use the local pause trim instead.";
    this.renderRepairControls();
    this.setFeedback(this.cutlineNote, "warn");
    return refuse(this.cutlineNote);
  }

  async applyPauseTrims(trims = localTrims, source = "Local") {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    const check = validateCutlineTrims(trims, this.protectedQuotes);
    if (!check.ok) return this.offerFallback(check.reason);
    this.repair = { source, trims: trims.map(({ start, end }) => ({ start, end })) };
    this.offerLocal = false;
    this.cutlineNote = "";
    await this.changed(["harborlight"]);
    const result = this.results.harborlight;
    const cut = result.cuts[0];
    const message = source + " pause trim · " + durationLabel(cut.outputDurationSec) + " · " + cut.reason;
    this.setFeedback(message, result.ready ? "ok" : "warn");
    return { ...this.describeCuts(result)[0], ok: result.ready, source, reason: message };
  }

  // Write Witness scopes locks by caller, owner, action family and edition.
  // One journal gives the receipt drawer a combined view without sharing a
  // seal, version counter, media attachment or recovery request across owners.
  initWitness() {
    return this.witnessReady ??= this.startWitness();
  }

  async startWitness() {
    if (typeof window !== "undefined" && !globalThis.indexedDB) throw new Error("Persistent storage is unavailable.");
    const exchange = (mode, request) => {
      const target = targets.find(t => peers[t].origin === request.proposal.owner &&
        peers[t].network === request.proposal.network && peers[t].preview.editionId === request.proposal.resourceRef);
      if (!target) throw new Error("Unknown publisher.");
      const peer = peers[target];
      const envelope = { intentId: request.intentId, idempotencyKey: request.idempotencyKey };
      if (mode === "commit") {
        const seal = this.seals[target];
        if (!seal || seal.digest !== request.payloadDigest || this.localEditor?.active) throw new Error("Seal changed.");
        Object.assign(envelope, { payloadDigest: request.payloadDigest, resource: request.resource,
          expectedVersion: request.expectedVersion, publicPayload: request.payload, mediaCuts: seal.mediaCuts });
      }
      return this.handoff({ handoffUrl: peer.handoff, peerOrigin: peer.origin, mode, envelope, signal: request.signal });
    };
    const witness = createWitness({
      ...this.storage, timeoutMs: 180000,
      transport: { name: "sealed-top-level-handoff",
        sendOnce: req => exchange("commit", req), status: req => exchange("reconcile", req) },
      ownerVerifier: async (answer, proposal) => {
        // First key comes through the exact-origin + popup + nonce channel.
        // Later replies must also match that publisher's previous signed proof.
        const previous = witness.getSnapshot().intents.find(i => i.owner === proposal.owner &&
          ["committed", "refused"].includes(i.state));
        let pin;
        if (previous) {
          const proof = await witness.exportProof(previous.intentId);
          const verified = await witness.verifyProof(proof, { trustedHead: previous.head });
          if (!verified.ownerVerified) return false;
          pin = proof.events.at(-1).data.ownerEvidence.publicKeyJwk;
        }
        // The SDK also checks intent/key, resource, args hash, version and
        // mutation flag before it can append a terminal state and unlock.
        return verifyOwnerSignature(answer?.receipt, pin);
      },
    });
    await witness.resume();
    this.witness = witness;
    witness.subscribe(() => this.syncWitnessUi());
    return witness;
  }

  intents(target) {
    return this.witness?.getSnapshot().intents.filter(i => i.owner === peers[target].origin &&
      i.resourceRef === peers[target].preview.editionId) ?? [];
  }

  alreadySaved(target) {
    const saved = this.intents(target).find(i => i.state === "committed");
    const result = this.results[target];
    if (!saved || !result || saved.peerRevision !== this.plans[target].revision) return false;
    const sent = saved.publicArgs.cuts;
    return sent.length === result.cuts.length && sent.every((c, i) => c.cutId === result.cuts[i].cutId &&
      c.wavSha256 === result.cuts[i].wavSha256 && c.vttSha256 === result.cuts[i].vttSha256);
  }

  checkReleasePackage({ targetPublisher: target, expectedVersion } = {}) {
    if (this.localEditor?.active) return privateRecording;
    if (!targets.includes(target)) return refuse("Choose harborlight or northquay.");
    if (target === "northquay" && this.stalePodcast) return refuse("Refresh Northquay’s live revision before approving.");
    if (expectedVersion !== this.version) return refuse("Stale vault version. Review the latest checks.");
    if (this.checking || !this.results[target]) return refuse("Wait for the checks to finish.");
    const plan = this.plans[target], activeCuts = this.results[target].cuts;
    if (this.intents(target).some(i => ["dispatching", "unknown"].includes(i.state))) {
      return { ...refuse("Check this publisher’s signed receipt before sending again."), locked: true };
    }
    if (this.alreadySaved(target)) return refuse("This publisher already saved these files.");
    if (!activeCuts.length || activeCuts.length !== plan.cuts.length) return refuse("Incomplete revision.");
    for (const [i, c] of activeCuts.entries()) {
      const slot = plan.cuts[i];
      if (!c.ready) return refuse(c.reason);
      if (c.cutId !== slot.cutId || c.purpose !== slot.purpose || c.cutRevision !== plan.revision ||
          c.keptSamples < slot.minDurationSec * SAMPLE_RATE || c.keptSamples > slot.maxDurationSec * SAMPLE_RATE ||
          c.survivingForbiddenSamples !== 0 || c.metadataChunksPresent !== 0 ||
          c.outputSegments.some(seg => this.withdrawnIntervals.some(w =>
            seg.sourceStartSample < w.endSample && w.startSample < seg.sourceEndSample))) return refuse("Cut failed release checks.");
      const verified = verifyProtectedQuotes({ masterWav: this.masterWav, masterCues: fixture.cues,
        protectedQuotes: this.protectedQuotes, redactionResult: c });
      if (!verified.ok) return refuse(verified.reason);
    }
    return { ok: true, targetPublisher: target, expectedVersion, activeCuts,
      studioOrigin: peers[target].origin, editionId: plan.editionId, studioRevision: plan.revision,
      attribution: plan.attributionRequired, termsVersion: plan.termsVersion,
      totalExcisedSamples: activeCuts.reduce((sum, c) => sum + c.excisedSamples, 0) };
  }

  async prepareReleasePackage(args) {
    await this.ensureMasterLoaded();
    if (this.localEditor?.active) return privateRecording;
    await this.initWitness();
    const check = this.checkReleasePackage(args);
    if (!check.ok) return check;
    const { targetPublisher: target, activeCuts, editionId, studioRevision, termsVersion, attribution } = check;
    const mediaCuts = activeCuts.map(c => ({ cutId: c.cutId, wavBytes: c.wavBytes.slice(), vttText: c.vttText }));
    const cuts = activeCuts.map(c => ({
      cutId: c.cutId, title: c.title, purpose: c.purpose, keptSamples: c.keptSamples,
      outputDurationMs: Math.round(c.outputDurationSec * 1000), excisedSamples: c.excisedSamples,
      clips: c.outputSegments.map(s => ({ startSample: s.sourceStartSample, endSample: s.sourceEndSample })),
      wavSha256: c.wavSha256, vttSha256: c.vttSha256,
    }));
    for (const [i, m] of mediaCuts.entries()) {
      if (await sha256BytesHex(m.wavBytes) !== cuts[i].wavSha256 || await sha256BytesHex(m.vttText) !== cuts[i].vttSha256) {
        return refuse("A file changed after verification.");
      }
    }
    const packageId = "OTS-" + target + "-" + studioRevision + "-" + (await domainHash("edition/v4", [cuts])).slice(0, 16);
    const publicPayload = { packageId, editionId, studioRevision, termsVersion, attribution, cuts,
      protectedQuotes: this.protectedQuotes.map(bounds), survivingForbiddenSamples: 0, metadataChunksPresent: 0 };
    const digest = await domainHash("args/v1", [publicPayload]);
    if (args.expectedVersion !== this.version || this.localEditor?.active) return refuse("The draft changed while sealing.");
    this.seals[target] = { packageId, publicPayload, mediaCuts, digest };
    this.observe({ kind: "package_sealed", contacted: false, packageId, cutCount: cuts.length });
    this.syncWitnessUi();
    return { ok: true, version: this.version, packageId, targetPublisher: target, studioRevision, cutCount: cuts.length,
      survivingForbiddenSamples: 0, totalExcisedSamples: check.totalExcisedSamples,
      cuts: cuts.map(c => ({ cutId: c.cutId, wavSha256Prefix: c.wavSha256.slice(0, 16), vttSha256Prefix: c.vttSha256.slice(0, 16) })) };
  }

  async deliverSealedPackageToStudio(target = "harborlight") {
    if (this.localEditor?.active) return privateRecording;
    if (!targets.includes(target)) return refuse("Unknown publisher.");
    if (this.pending.has(target)) return { ...refuse("Delivery in progress."), locked: true };
    this.pending.add(target);
    try {
      await this.ensureMasterLoaded();
      const witness = await this.initWitness();
      const args = { targetPublisher: target, expectedVersion: this.version };
      const sealed = this.seals[target] ? this.checkReleasePackage(args) : await this.prepareReleasePackage(args);
      if (!sealed.ok) return sealed;
      const peer = peers[target], seal = this.seals[target];
      const payload = seal.publicPayload;
      const expectedVersion = this.intents(target).find(i => Number.isSafeInteger(i.resultVersion))?.resultVersion ?? 0;
      const intent = await witness.propose({
        caller: cfg.selfOrigin, owner: peer.origin, network: peer.network, action: "accept_cleared_edition",
        effect: "irreversible", resourceRef: payload.editionId, expectedVersion, expiry: Date.now() + 600000,
        policyHash: await domainHash("policy/v4", [peer.network, payload.termsVersion, payload.protectedQuotes]),
        peerRevision: payload.studioRevision, publicArgs: payload,
      });
      if (intent.state !== "prepared") return { ...refuse("Delivery locked. Check the receipt."), locked: true };
      // An interrupted review can be resumed only for the same exact files.
      if (intent.argsHash !== seal.digest) {
        await witness.reviewAndSend(intent.intentId, { confirmFn: () => false });
        return refuse("An earlier unsent review was cancelled. Review this draft again.");
      }
      const outcome = await witness.reviewAndSend(intent.intentId, {
        role: "contributor",
        confirmFn: async review => {
          const files = review.publicArgs.cuts.map(c =>
            c.title + " · " + durationLabel(c.keptSamples / SAMPLE_RATE) + " · WAV + VTT").join(", ");
          const confirmed = await this.openConsentDialog({
            title: "Send to " + peer.label + "?", destination: review.owner,
            purpose: "Rev " + review.peerRevision + " · " + files + ". Credit “" + payload.attribution +
              "”. Confirm the save in the publisher’s window.",
            payload: payload.packageId, approve: "Approve & send ↗",
          });
          return confirmed && !this.localEditor?.active && this.seals[target] === seal && !this.checking;
        },
      });
      return await this.reportOutcome(target, outcome);
    } finally {
      this.pending.delete(target);
      this.syncWitnessUi();
    }
  }

  async reconcileUnknownIntent(intentId = null, target = "harborlight") {
    if (this.localEditor?.active) return privateRecording;
    const witness = await this.initWitness();
    if (intentId) target = targets.find(t => this.intents(t).some(i => i.intentId === intentId));
    if (!target || !targets.includes(target)) return refuse("Unknown publisher.");
    const intent = this.intents(target).find(i => i.state === "unknown" && (!intentId || i.intentId === intentId));
    if (!intent) return { ok: true, none: true };
    return this.reportOutcome(target, await witness.reconcile(intent.intentId));
  }

  async reportOutcome(target, outcome) {
    const label = peers[target].label;
    let message = {
      committed: label + " saved this edition. Signed receipt verified.",
      unknown: label + " hasn’t returned a verified receipt. Sending stays locked after reload. Check what was saved.",
      refused: label + " signed a refusal. Nothing was saved.",
      cancelled: "Review cancelled. Nothing sent.",
    }[outcome.state];
    if (outcome.state === "refused") {
      const proof = await this.witness.exportProof(outcome.intentId);
      const receipt = proof.events.at(-1).data.ownerEvidence;
      delete this.seals[target];
      if (target === "northquay" && receipt.reason?.startsWith("STALE_REVISION")) {
        message = "Northquay refused the older approval. Refresh its live revision before approving again.";
        if (this.plans.northquay.revision === outcome.peerRevision) {
          this.stalePodcast = true;
          await this.changed(["northquay"]);
        }
      }
    }
    this.setFeedback(message, outcome.state === "committed" ? "ok" : "warn");
    setText("handoff-summary-line", message);
    return { ...outcome, ok: outcome.state === "committed" };
  }

  setFeedback(message, kind = "") {
    const el = byId("vault-feedback");
    if (!el) return;
    el.className = ("status-box " + kind).trim();
    el.textContent = message;
  }

  syncWitnessUi() {
    if (typeof document === "undefined") return;
    let locked = false;
    const summaries = [];
    for (const t of targets) {
      const { id, label } = peers[t];
      const entries = this.intents(t), current = entries[0];
      const unknown = entries.find(i => i.state === "unknown");
      const pending = Boolean(unknown || entries.some(i => i.state === "dispatching"));
      locked ||= pending;
      const saved = this.alreadySaved(t);
      const send = byId("send-" + id + "-btn");
      if (send) {
        send.disabled = !this.witness || !this.results[t]?.ready || saved || pending ||
          this.checking || this.pending.has(t) || this.localEditor?.active;
        send.title = pending ? "Check the outstanding delivery" : saved ? "Already saved" :
          this.results[t]?.ready ? "Review verified audio and captions" : "Resolve the blocked edit first";
      }
      const reconcile = byId("reconcile-" + id + "-btn");
      if (reconcile) reconcile.hidden = !unknown;
      const status = unknown ? "Reply missing · Locked" : ({
        dispatching: "Sending…", prepared: "Awaiting review", committed: "Signed receipt verified",
        refused: "Signed refusal", cancelled: "Cancelled", expired: "Review expired",
      }[current?.state] ?? (this.seals[t] ? "Sealed" : "Not sent"));
      setText(id + "-receipt-pill", status);
      if (current || this.seals[t]) summaries.push(label + " · " + status);
    }
    byId("handoff-section")?.classList.toggle("locked", locked);
    setText("handoff-summary-line", this.storageFailed ? "Persistent storage is unavailable. Delivery disabled." :
      summaries.join("  /  ") || "Nothing has been sent yet.");
  }

  stopPreview() {
    this.tour?.stop();
    if (this.preview) {
      this.preview.pause();
      this.preview = null;
      URL.revokeObjectURL(this.previewUrl);
    }
    for (const audio of globalThis.document?.querySelectorAll?.("audio") ?? []) audio.pause();
  }

  playCuePreview(cue) {
    this.stopPreview();
    const master = this.localEditor?.recording?.masterWav ?? this.masterWav;
    if (!master || typeof Audio === "undefined") return;
    // Slice the requested samples instead of relying on coarse timeupdate
    // events, which can let the next sentence play in a personal recording.
    const bytes = encodePcm16MonoWav(master.samples.subarray(cue.startSample, cue.endSample));
    this.previewUrl = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
    const player = this.preview = new Audio(this.previewUrl);
    player.onended = () => { if (player === this.preview) this.stopPreview(); };
    player.play().catch(() => {
      if (player !== this.preview) return;
      this.stopPreview();
      this.setFeedback("Use the player to start playback.", "warn");
    });
  }

  drawMasterWaveform() {
    const local = this.localEditor?.active ? this.localEditor : null;
    const master = local?.recording.masterWav ?? this.masterWav;
    const ranges = [
      ...[...(local ? local.protectedSpans.values() : this.protectedQuotes)].map(s => ({ ...s, color: "#c7f2cf" })),
      ...[...(local ? local.spans.values() : this.withdrawnIntervals)].map(s => ({ ...s, color: "#ffcfbc" })),
    ];
    if (local?.selection) ranges.push({ ...local.selection, color: "#f2d080" });
    drawWave(byId("master-waveform"), master?.samples, ranges, "#18695f", local?.recording.peaks ?? this.masterPeaks);
  }

  renderCueList() {
    const list = byId("cue-list");
    if (!list) return;
    const rows = fixture.cues.map(cue => {
      const cut = this.withdrawals.has(cue.id), kept = !cut && this.protections.has(cue.id);
      const row = element("div", "", "cue-row" + (cut ? " withdrawn" : kept ? " protected" : ""));
      const time = element("span", cue.startSec.toFixed(3) + "–" + cue.endSec.toFixed(3) + " s", "cue-time");
      const controls = element("div", "", "cue-controls");
      const button = (label, pressed, run) => {
        const b = element("button", label, "btn btn-secondary btn-sm");
        b.type = "button";
        b.onclick = run;
        if (pressed !== null) b.setAttribute("aria-pressed", String(pressed));
        controls.append(b);
        return b;
      };
      button("▶ Play", null, () => this.playCuePreview(cue));
      button("🔒 Keep whole", kept, () => this.setSentenceProtection({ cueId: cue.id, protected: !kept })).dataset.protectCue = cue.id;
      button(cut ? "Restore" : "✂ Cut out", cut, () => this.setSentenceWithdrawal({ cueId: cue.id, withdrawn: !cut })).dataset.toggleCue = cue.id;
      row.append(time, element("p", cue.text, "cue-text"), controls);
      return row;
    });
    list.replaceChildren(...rows);
  }

  renderRepairControls() {
    const local = this.localEditor?.active;
    const status = byId("cutline-status-note");
    const cut = this.results.harborlight?.cuts[0];
    if (status) {
      status.textContent = this.cutlineNote || (this.repair && cut ?
        this.repair.source + " pause trim · " + durationLabel(cut.outputDurationSec) + " · " + cut.reason :
        "Cutline receives only start and end times. Your words and audio stay here.");
      if (this.offerLocal && !local) {
        const fallback = element("button", "Use local pause trim (no Cutline)", "btn btn-secondary btn-sm");
        fallback.id = "local-trim-btn";
        fallback.onclick = () => this.applyPauseTrims();
        status.append(" ", fallback);
      }
    }
    byId("repair-headline-btn")?.remove();
    const refresh = byId("podcast-refresh-btn");
    if (!local && refresh && !this.stalePodcast && this.plans.northquay.revision === 3 && !this.headline) {
      const repair = element("button", "Trim headline pauses locally", "btn btn-secondary btn-sm");
      repair.id = "repair-headline-btn";
      repair.onclick = async () => {
        this.headline = true;
        await this.changed(["northquay"]);
        this.setFeedback("Rechecked the chapter and the locally trimmed headline.", "ok");
      };
      refresh.after(repair);
    }
  }

  renderCard(id, cut, ready, description, limit) {
    const audio = byId(id + "-audio");
    const badge = byId(id + "-status-badge");
    if (badge) {
      badge.textContent = !cut ? "Checking…" : ready ? "🟢 Ready" : "🔴 Blocked";
      badge.className = "pill " + (ready ? "pill-teal" : "pill-vermilion");
    }
    const card = byId("pub-card-" + id);
    card?.classList.toggle("blocked", !ready);
    card?.classList.toggle("ready", ready);
    setText(id + "-verdict-text", description);
    setText(id + "-duration-text", cut ? durationLabel(cut.outputDurationSec) : "");
    setText(id + "-limit-label", limit);
    for (const url of this.urls.get(id) ?? []) URL.revokeObjectURL(url);
    const urls = [];
    this.urls.set(id, urls);
    const blob = (value, type) => {
      const url = URL.createObjectURL(new Blob([value], { type }));
      urls.push(url);
      return url;
    };
    const wav = cut?.keptSamples ? blob(cut.wavBytes, "audio/wav") : null;
    if (audio) {
      audio.pause();
      if (wav) audio.src = wav;
      else { audio.removeAttribute("src"); audio.load(); }
      audio.setAttribute("aria-label", (cut?.title ?? id) + (ready ? " preview" : " blocked preview"));
    }
    drawWave(byId(id + "-wave"), wav ? parsePcm16MonoWav(cut.wavBytes).samples : null, [], ready ? "#18695f" : "#b23d2c");
    for (const format of ["wav", "vtt"]) {
      const a = byId(id + "-download-" + format);
      if (!a) continue;
      if (ready && wav) {
        a.href = format === "wav" ? wav : blob(cut.vttText, "text/vtt;charset=utf-8");
        a.download = cut.cutId + "." + format;
      } else a.removeAttribute("href");
      a.setAttribute("aria-disabled", String(!ready));
      a.title = ready ? "" : "Download available after verification";
    }
  }

  renderDerivativeCuts(localResult) {
    if (typeof document === "undefined") return;
    const local = this.localEditor?.active;
    setText("publishers-heading", local ? "2. Your local edits" : "2. Who wants to use it?");
    setText("radio-name", local ? "Full release" : "Harborlight Community Radio");
    setText("podcast-name", local ? "Highlight" : "Northquay Podcast Syndicate");
    for (const [i, t] of targets.entries()) {
      const { id } = peers[t];
      if (local) {
        const c = localResult?.cuts[i];
        this.renderCard(id, c, !!c?.ready, c?.reason ?? "Checking…", "Local only · No uploads");
        continue;
      }
      const result = this.results[t];
      const plan = this.plans[t];
      const cut = result?.cuts.find(c => !c.ready) ?? result?.cuts[0];
      const rev3 = plan.revision === 3;
      const limit = "Maximum " + plan.cuts[0].maxDurationSec + " seconds" +
        (t === "northquay" ? " · Rev " + plan.revision : "") + (rev3 ? " · Headline ≤ 4.5 seconds" : "");
      const description = t === "northquay" && this.stalePodcast ? "Approval out of date. Refresh the live revision." :
        !cut ? "Verification unavailable." : !rev3 ? cut.reason :
        result.ready ? "Chapter and " + durationLabel(result.cuts[1].outputDurationSec) + " headline cleared." :
          cut.title + " · " + cut.reason;
      this.renderCard(id, cut, !!result?.ready, description, limit);
    }
    this.renderRepairControls();
    this.syncWitnessUi();
  }

  renderAll() {
    if (typeof document === "undefined" || this.localEditor?.active) return;
    this.stopPreview();
    const cut = this.results.harborlight?.cuts[0];
    this.tour?.render({ keepPreview: this.keepPreview, protectedNow: this.protections.has(quote.id),
      withdrawn: this.withdrawals.has(quote.id), repaired: this.repair && cut?.ready ? cut : null });
    setText("vault-version-pill", "Version " + this.version);
    setText("master-wave-status", "Original recording · " + durationLabel(this.masterWav.durationSec));
    setText("master-meta-badge", "Hidden file tags removed from every export");
    const live = targets.filter(t => this.plans[t].source.startsWith("live"));
    setText("peer-source-pill", live.length === 2 ? "Both plans live" :
      live.length ? peers[live[0]].label + " live · Other preview local" : "Local preview");
    this.drawMasterWaveform();
    this.renderCueList();
    this.renderDerivativeCuts();
  }

  async initDom() {
    if (typeof document === "undefined" || this.mounted) return;
    this.mounted = true;
    const pill = byId("vault-origin-pill");
    if (pill) pill.title = cfg.selfOrigin;
    for (const id of ["switch-to-producer", "footer-studio-link", "switch-to-syndicate", "footer-syndicate-link"]) {
      const link = byId(id);
      if (link) link.href = id.includes("syndicate") ? cfg.syndicatePageUrl : cfg.peerPageUrl;
    }
    this.syncWitnessUi();
    const recovery = this.initWitness().catch(() => { this.storageFailed = true; this.syncWitnessUi(); });
    try {
      await this.ensureMasterLoaded();
      this.tour = new ListeningTour(this, this.pair);
      if (byId("byo-status") && byId("byo-audio-input")) this.localEditor = new CheckedLocalEditor(this);
      this.renderAll();
    } catch (error) {
      setText("master-wave-status", "Couldn’t load or verify the school vote recording.");
      this.setFeedback("Reload to try the recording again. Delivery remains unavailable.", "err");
      console.error(error);
    }
    document.addEventListener?.("play", event => {
      this.tour?.stop();
      this.preview?.pause();
      for (const audio of document.querySelectorAll("audio")) if (audio !== event.target) audio.pause();
    }, true);
    const bind = (id, run) => byId(id)?.addEventListener("click", async () => {
      setDisabled(id, true);
      try {
        const outcome = await run();
        if (outcome?.ok === false && outcome.reason && !outcome.state) this.setFeedback(outcome.reason, "warn");
      } catch {
        this.setFeedback("Couldn’t complete this step. Check the latest draft and delivery receipts.", "err");
      } finally {
        setDisabled(id, false);
        this.syncWitnessUi();
      }
    });
    bind("ask-publishers-btn", () => this.checkPublishers());
    bind("ask-cutline-btn", () => this.askCutline());
    bind("podcast-refresh-btn", () => this.refreshPodcast());
    bind("reset-vault-btn", () => this.resetEdits());
    for (const t of targets) {
      bind("send-" + peers[t].id + "-btn", () => this.deliverSealedPackageToStudio(t));
      bind("reconcile-" + peers[t].id + "-btn", () => this.reconcileUnknownIntent(null, t));
    }
    await recovery;
    const drawer = byId("vault-witness-drawer");
    if (drawer && this.witness) {
      const { defineDrawer } = await import("../witness/oaw-write-witness-drawer.js");
      defineDrawer();
      drawer.attach?.(this.witness, { expanded: true, onReconcile: id => this.reconcileUnknownIntent(id) });
    }
    this.syncWitnessUi();
  }
}

export class VaultApp {
  static page = new VaultPage();
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => void VaultApp.page.initDom(), { once: true });
  } else void VaultApp.page.initDom();
}
