// SPDX-License-Identifier: Apache-2.0
// Authoritative page controller for Site A (Only These Seconds — Narrator Vault).
// Shared identically between the interactive waveform workbench and site-actions.js.
//
// Zero private narrator fields (archiveHandle, embargoRationale, master WAV bytes) ever
// leave this browser or enter tool results sent to peer origins.

import { LocalEditor } from "./byo-audio.js";
import { SITE_CONFIG } from "./config.js";
import { FALLBACK_PRODUCER_CUTS, INTERVIEW_FIXTURE } from "./interview-data.js";
import {
  computeWaveformPeaks,
  encodePcm16MonoWav,
  parsePcm16MonoWav,
  redactAllCuts,
  sha256BytesHex,
  SAMPLE_RATE,
} from "./pcm-redactor.js";
import { buildSyntheticTestMaster, runHeldOutBenchmark } from "./benchmark-suite.js";
import { openSealedHandoff } from "./handoff-client.js";
import { createWitness, domainHash, verifyOwnerSignature } from "../witness/oaw-write-witness.mjs";

/**
 * Fallback deterministic synthetic PCM matching INTERVIEW_FIXTURE.totalSamples when running
 * under Node.js unit tests without browser fetch.
 */
function buildNodeFallbackMaster() {
  const sampleCount = INTERVIEW_FIXTURE.totalSamples;
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 480) {
    const val = Math.round(6000 * Math.sin((2 * Math.PI * 330 * i) / SAMPLE_RATE));
    samples[i] = val;
  }
  return parsePcm16MonoWav(encodePcm16MonoWav(samples, SAMPLE_RATE));
}

const cue3 = INTERVIEW_FIXTURE.cues.find(cue => cue.id === "cue-3");
const localOnly = Object.freeze({ ok: false, reason: "Personal recordings are only available in the local editor." });
const draftKey = "ots_vault_draft_v3";
const privateText = "[Kept private in browser — not sent to AI]";
const sentence = cue => "Sentence " + cue.id.split("-")[1];
const cutName = cut => ({ radio_feature: "Documentary Feature", promo_teaser: "Season 4 Promo Trailer" }[cut.cutId] ?? cut.title);
const repairs = {
  insert_opening: ["Open with the bakery", "Use Sentence 1 about the ovens that stayed lit."],
  insert_bridge: ["Open with the footbridge", "Use Sentence 4 about the day the river dropped."],
  hold_teaser: ["Hold the trailer", "Send only the documentary. Ask the producer for a new trailer."],
};

export class VaultPage {
  constructor() {
    this.version = 0;
    this.masterWav = null;
    this.masterPeaks = null;
    this.peerSource = "cached_preview";
    this.peerCutsMeta = structuredClone(FALLBACK_PRODUCER_CUTS);
    this.withdrawals = new Map(); // cueId -> Set(purposes)
    this.selectedRepairId = "none";
    this.redactionResult = null;
    this.sealedPackage = null;
    this.ownerExpectedVersion = 0;
    this.activeIntentId = null;
    this.customsGuard = null;
    this.audioUrls = [];
    this.masterUrl = null;
    this.witness = null;
    this.policyHash = null;
  }

  async initWitness() {
    if (this.witness) return this.witness;
    this.policyHash = await domainHash("policy/v1", [
      SITE_CONFIG.selfOrigin,
      SITE_CONFIG.peerOrigin,
      SITE_CONFIG.peerNetworkName,
      INTERVIEW_FIXTURE.allowedPurposes,
    ]);
    const self = this;
    this.witness = createWitness({
      namespace: "only-these-seconds-v1",
      timeoutMs: 180000,
      transport: {
        name: "sealed-top-level-handoff",
        async sendOnce(req) {
          const mediaCuts = self.sealedPackage?.mediaCuts || [];
          return openSealedHandoff({
            handoffUrl: SITE_CONFIG.peerHandoffUrl,
            peerOrigin: SITE_CONFIG.peerOrigin,
            mode: "commit",
            envelope: {
              intentId: req.intentId,
              idempotencyKey: req.idempotencyKey,
              payloadDigest: req.payloadDigest,
              resource: req.resource,
              expectedVersion: req.expectedVersion,
              publicPayload: req.payload,
              mediaCuts,
            },
            signal: req.signal,
          });
        },
        async status(req) {
          return openSealedHandoff({
            handoffUrl: SITE_CONFIG.peerHandoffUrl,
            peerOrigin: SITE_CONFIG.peerOrigin,
            mode: "reconcile",
            envelope: {
              intentId: req.intentId,
              idempotencyKey: req.idempotencyKey,
            },
            signal: req.signal,
          });
        },
      },
      async ownerVerifier(raw) {
        if (!raw || typeof raw !== "object" || raw.found === false || raw.status === "not_found") {
          return { verified: false };
        }
        if (raw.receipt && (await verifyOwnerSignature(raw.receipt))) {
          if (raw.status === "committed" && Number.isInteger(raw.receipt.resultVersion)) {
            self.ownerExpectedVersion = Math.max(self.ownerExpectedVersion, raw.receipt.resultVersion);
          }
          return {
            verified: true,
            state: raw.receipt.status,
            receipt: raw.receipt,
            resultVersion: raw.receipt.resultVersion,
            mutated: raw.receipt.mutated,
          };
        }
        return { verified: false };
      },
    });

    this.witness.subscribe((snap) => {
      this.syncWitnessUi(snap);
    });
    await this.witness.resume();
    return this.witness;
  }

  attachCustomsGuard(guard) {
    this.customsGuard = guard;
    if (this.witness) {
      void this.witness.recordObservation({
        kind: "security_guard",
        router: "Otari / OpenRouter / BYOK",
        keyStatus: "none",
        contacted: false,
        contactedOrigin: SITE_CONFIG.selfOrigin,
        customsVerdict: "ARMED_STRICT",
        summary: "Partner verification enabled with strict checks and locks.",
        sly_data: {
          allowed: [],
          blocked: ["archiveHandle", "narratorLegalName", "embargoRationale", "masterWavBytes"],
        },
      });
    }
  }

  saveDraft(reset = false) {
    if (typeof window === "undefined" || !this.sourceFingerprint) return;
    try {
      if (reset) window.localStorage.removeItem(draftKey);
      else window.localStorage.setItem(draftKey, JSON.stringify({
        sourceFingerprint: this.sourceFingerprint,
        withdrawals: Array.from(this.withdrawals, ([id, purposes]) => [id, [...purposes]]),
        selectedRepairId: this.selectedRepairId,
        peerSource: this.peerSource,
        peerRevision: this.peerCutsMeta.revision,
        version: this.version,
      }));
      this.draftWarning("");
    } catch {
      this.draftWarning("Draft storage unavailable. Reloading may lose your edits. Download the cleared files now.");
    }
  }

  draftWarning(message) {
    const warning = globalThis.document?.querySelector("#draft-warning");
    if (warning) {
      warning.textContent = message;
      warning.hidden = !message;
    }
  }

  restoreDraft() {
    try {
      const draft = JSON.parse(window.localStorage.getItem(draftKey));
      if (!draft) return;
      if (draft.sourceFingerprint !== this.sourceFingerprint) {
        this.draftWarning("A draft belongs to a different recording. Review this tape before sending.");
        return;
      }
      const withdrawals = new Map();
      for (const [id, purposes] of draft.withdrawals) {
        if (!INTERVIEW_FIXTURE.cues.some(c => c.id === id) || !Array.isArray(purposes) ||
            !purposes.length || !purposes.every(p => INTERVIEW_FIXTURE.allowedPurposes.includes(p))) {
          throw new Error("Invalid saved withdrawal");
        }
        withdrawals.set(id, new Set(purposes));
      }
      this.withdrawals = withdrawals;
      if (Object.hasOwn(INTERVIEW_FIXTURE.repairOptions, draft.selectedRepairId)) {
        this.selectedRepairId = draft.selectedRepairId;
      }
      if (Number.isSafeInteger(draft.version) && draft.version >= 0) this.version = draft.version;
      // The bundled plan mirrors the studio at this revision. Never represent a
      // different revision as verified, or contact the studio on a reload.
      if (draft.peerSource === "live_origin_b" && draft.peerRevision === this.peerCutsMeta.revision) {
        this.peerSource = draft.peerSource;
        this.restoredPeer = true;
      } else if (draft.peerRevision !== this.peerCutsMeta.revision) {
        this.draftWarning("Your privacy edits are restored. The studio revision changed. Check its latest list.");
      }
      this.setFeedback("Saved edits restored for this recording. Review the cuts below.", "ok");
    } catch {
      this.draftWarning("Couldn’t read your saved edits. Review every sentence before sending.");
    }
  }

  async resetEdits() {
    this.withdrawals.clear();
    this.selectedRepairId = "none";
    this.sealedPackage = null;
    this.peerSource = "cached_preview";
    this.restoredPeer = false;
    this.peerCutsMeta = structuredClone(FALLBACK_PRODUCER_CUTS);
    this.version += 1;
    this.saveDraft(true);
    await this.recomputeRedactions();
    this.setFeedback("Original edits restored. You can choose new sentences to keep private.", "ok");
  }

  ensureMasterLoaded() {
    return this.loading ??= this.loadMaster().catch(error => {
      this.loading = null;
      throw error;
    });
  }

  async loadMaster() {
    if (typeof window === "undefined" || typeof fetch !== "function") {
      this.masterWav = buildNodeFallbackMaster();
      this.masterPeaks = computeWaveformPeaks(this.masterWav.samples, 280);
      await this.recomputeRedactions();
      return this.masterWav;
    }

    const res = await fetch(INTERVIEW_FIXTURE.mediaPath);
    if (!res.ok) {
      throw new Error(`Could not load master WAV (${res.status}).`);
    }
    const buf = await res.arrayBuffer();
    this.sourceFingerprint = await sha256BytesHex(buf);
    this.masterWav = parsePcm16MonoWav(buf, { expectedSampleRate: SAMPLE_RATE });
    this.restoreDraft();
    this.masterPeaks = computeWaveformPeaks(this.masterWav.samples, 280);

    const player = document.querySelector("#master-audio-player");
    if (player) {
      if (this.masterUrl) URL.revokeObjectURL(this.masterUrl);
      this.masterUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
      player.src = this.masterUrl;
    }
    const waveStatus = document.querySelector("#master-wave-status");
    if (waveStatus) {
      waveStatus.textContent = `Original tape · ${this.masterWav.durationSec.toFixed(1)} s`;
    }
    const metaBadge = document.querySelector("#master-meta-badge");
    if (metaBadge) {
      metaBadge.textContent = "Hidden file tags: stripped clean (0 on export)";
    }
    await this.recomputeRedactions();
    return this.masterWav;
  }

  buildEffectiveCutPlans(repairId = this.selectedRepairId) {
    const baseCuts = this.peerCutsMeta.cuts.map((c) => ({
      ...c,
      clips: c.clips.map((cl) => ({ ...cl })),
    }));
    const repair = INTERVIEW_FIXTURE.repairOptions[repairId] || INTERVIEW_FIXTURE.repairOptions.none;

    if (repair.holdCutId) {
      return baseCuts.filter((c) => c.cutId !== repair.holdCutId);
    }
    if (repair.replacementClip) {
      for (const cut of baseCuts) {
        if (cut.cutId === "promo_teaser") {
          // Replace the withdrawn mid-interview hook with the narrator-approved clip.
          const closingClip = cut.clips.find((cl) => cl.clipId !== "teaser_hook_mid") || cut.clips[cut.clips.length - 1];
          cut.clips = [
            { ...repair.replacementClip },
            { ...closingClip },
          ];
        }
      }
    }
    return baseCuts;
  }

  getWithdrawnIntervalsArray(overrideCue = null) {
    const map = new Map();
    for (const [k, v] of this.withdrawals.entries()) {
      map.set(k, new Set(v));
    }
    if (overrideCue) {
      if (overrideCue.withdrawn) {
        map.set(overrideCue.cueId, new Set(overrideCue.purposes));
      } else {
        map.delete(overrideCue.cueId);
      }
    }
    const list = [];
    for (const cue of INTERVIEW_FIXTURE.cues) {
      const purposes = map.get(cue.id);
      if (purposes && purposes.size > 0) {
        list.push({
          cueId: cue.id,
          startSample: cue.startSample,
          endSample: cue.endSample,
          purposes: Array.from(purposes),
        });
      }
    }
    return list;
  }

  async recomputeRedactions() {
    if (!this.masterWav) return null;
    const cutPlans = this.buildEffectiveCutPlans(this.selectedRepairId);
    const version = this.version;
    this.redactionResult = null;
    const result = await redactAllCuts({
      masterWav: this.masterWav,
      masterCues: INTERVIEW_FIXTURE.cues,
      cutPlans,
      withdrawnIntervals: this.getWithdrawnIntervalsArray(),
      allowedPurposes: INTERVIEW_FIXTURE.allowedPurposes,
    });
    if (version !== this.version) return null;
    this.redactionResult = result;
    if (typeof document !== "undefined") {
      this.renderAll();
    }
    return this.redactionResult;
  }

  getPublicTerms() {
    return {
      ok: true,
      vaultName: "Only These Seconds — Narrator Vault",
      vocabularyVersion: "ots-rights/v1",
      handoffProtocol: "ots-handoff/v1",
      sampleRate: SAMPLE_RATE,
      supportedPurposes: [...INTERVIEW_FIXTURE.allowedPurposes],
      metadataChunksAllowedOnExport: 0,
      privacyBoundary: "Original recording, archive ID, legal identity and private notes stay in the vault.",
    };
  }

  toolCue(cue, purposes = this.withdrawals.get(cue.id)) {
    const { id, startSec, endSec, durationSec, sensitivity } = cue;
    const withdrawnPurposes = Array.from(purposes || []);
    const textRedacted = sensitivity !== "public" || withdrawnPurposes.length > 0;
    const reusedInCuts = this.peerCutsMeta.cuts
      .filter(cut => cut.clips.some(cl => cl.startSample < cue.endSample && cl.endSample > cue.startSample))
      .map(cut => cut.cutId);
    return { id, startSec, endSec, durationSec, sensitivity, withdrawnPurposes, reusedInCuts,
      textRedacted, text: textRedacted ? privateText : cue.text };
  }

  getState() {
    if (this.localEditor?.active) return localOnly;
    const cues = INTERVIEW_FIXTURE.cues.map(cue => this.toolCue(cue));

    const cutsSummary = (this.redactionResult?.cuts || []).map((c) => ({
      cutId: c.cutId,
      title: c.title,
      purpose: c.purpose,
      cutRevision: c.cutRevision,
      originalDurationSec: c.originalDurationSec,
      outputDurationSec: c.outputDurationSec,
      minDurationSec: c.minDurationSec,
      durationConstraintMet: c.durationConstraintMet,
      durationShortfallSec: c.durationShortfallSec,
      excisedSamples: c.excisedSamples,
      survivingForbiddenSamples: c.survivingForbiddenSamples,
      metadataChunksPresent: c.metadataChunksPresent,
      wavSha256Prefix: c.wavSha256 ? c.wavSha256.slice(0, 16) : null,
      mappedCueCount: c.mappedCues?.length || 0,
    }));

    const witnessSnap = this.witness ? this.witness.getSnapshot() : null;
    const lockedUnknown = witnessSnap?.intents.find((i) => i.state === "unknown") || null;

    return {
      ok: true,
      interviewId: INTERVIEW_FIXTURE.interviewId,
      title: INTERVIEW_FIXTURE.title,
      sampleRate: SAMPLE_RATE,
      totalSamples: INTERVIEW_FIXTURE.totalSamples,
      durationSec: INTERVIEW_FIXTURE.durationSec,
      version: this.version,
      peerStudioName: SITE_CONFIG.peerLabel,
      peerStudioLink: SITE_CONFIG.peerPageUrl,
      peerCutSource: this.peerSource,
      studioRevision: this.peerCutsMeta.revision,
      termsVersion: this.peerCutsMeta.termsVersion,
      selectedRepairId: this.selectedRepairId,
      heldCutIds: this.selectedRepairId === "hold_teaser" ? ["promo_teaser"] : [],
      cues,
      cuts: cutsSummary,
      summary: this.redactionResult?.summary || null,
      repairOptions: Object.values(INTERVIEW_FIXTURE.repairOptions).map((r) => ({
        id: r.id,
        label: r.label,
        summary: r.replacementClip ? "Replace the trailer opening with the selected approved sentence." : r.summary,
      })),
      sealedPackage: this.sealedPackage
        ? {
            packageId: this.sealedPackage.packageId,
            releaseScope: this.sealedPackage.releaseScope,
            cutCount: this.sealedPackage.publicPayload.cuts.length,
            totalExcisedSamples: this.sealedPackage.publicPayload.totalExcisedSamples,
            readyForTopLevelHandoff: true,
          }
        : null,
      lockedUnknownIntentId: lockedUnknown?.intentId || null,
      privacyGuarantee: "Master audio, archive handle, and private embargo rationale are omitted from tool results and never cross origins.",
    };
  }

  async previewWithdrawal(args = {}) {
    if (this.localEditor?.active) return localOnly;
    await this.ensureMasterLoaded();
    const cue = INTERVIEW_FIXTURE.cues.find((c) => c.id === args.cueId);
    if (!cue) {
      return { ok: false, field: "cueId", reason: `Unknown cue "${args.cueId}".` };
    }
    const purposes = Array.isArray(args.purposes) && args.purposes.length
      ? args.purposes
      : ["radio_documentary", "promo_teaser"];
    for (const p of purposes) {
      if (!INTERVIEW_FIXTURE.allowedPurposes.includes(p)) {
        return { ok: false, field: "purposes", reason: `Unknown purpose "${p}".` };
      }
    }

    const preview = await redactAllCuts({
      masterWav: this.masterWav,
      masterCues: INTERVIEW_FIXTURE.cues,
      cutPlans: this.buildEffectiveCutPlans("none"),
      withdrawnIntervals: this.getWithdrawnIntervalsArray({ cueId: cue.id, withdrawn: true, purposes }),
      allowedPurposes: INTERVIEW_FIXTURE.allowedPurposes,
    });

    return {
      ok: true,
      dryRun: true,
      cueId: cue.id,
      cue: this.toolCue(cue, purposes),
      purposes,
      summary: preview.summary,
      cuts: preview.cuts.map((c) => ({
        cutId: c.cutId,
        title: c.title,
        originalDurationSec: c.originalDurationSec,
        outputDurationSec: c.outputDurationSec,
        excisedSamples: c.excisedSamples,
        survivingForbiddenSamples: c.survivingForbiddenSamples,
        durationConstraintMet: c.durationConstraintMet,
        durationShortfallSec: c.durationShortfallSec,
      })),
      recommendedRepairOptions: preview.summary.brokenDurationCuts.length > 0
        ? [
            INTERVIEW_FIXTURE.repairOptions.insert_opening,
            INTERVIEW_FIXTURE.repairOptions.insert_bridge,
            INTERVIEW_FIXTURE.repairOptions.hold_teaser,
          ].map((r) => ({ id: r.id, label: r.label }))
        : [],
    };
  }

  async setSentenceWithdrawal(args = {}) {
    if (this.localEditor?.active) return localOnly;
    await this.ensureMasterLoaded();
    const cue = INTERVIEW_FIXTURE.cues.find((c) => c.id === args.cueId);
    if (!cue) {
      return { ok: false, field: "cueId", reason: `Unknown cue "${args.cueId}".` };
    }
    if (typeof args.withdrawn !== "boolean") {
      return { ok: false, field: "withdrawn", reason: "withdrawn must be true or false." };
    }
    const purposes = Array.isArray(args.purposes) && args.purposes.length
      ? args.purposes
      : ["radio_documentary", "promo_teaser"];
    for (const p of purposes) {
      if (!INTERVIEW_FIXTURE.allowedPurposes.includes(p)) {
        return { ok: false, field: "purposes", reason: `Unknown purpose "${p}".` };
      }
    }

    if (args.withdrawn) {
      this.withdrawals.set(cue.id, new Set(purposes));
    } else {
      this.withdrawals.delete(cue.id);
      if (cue.id === "cue-3") this.selectedRepairId = "none";
    }
    this.sealedPackage = null;
    this.version += 1;
    this.saveDraft();
    if (!await this.recomputeRedactions()) return { ok: false, reason: "A newer edit replaced this one." };

    const state = this.getState();
    this.setFeedback(
      args.withdrawn
        ? `${sentence(cue)} is private in the selected edits. ${state.summary.totalExcisedSec.toFixed(2)} s removed across all edits.${state.summary.brokenDurationCuts.length ? " Check the length of the edits below." : ""}`
        : `${sentence(cue)} restored. You can hear it in the original edits again.`,
      args.withdrawn && state.summary.brokenDurationCuts.length ? "warn" : "ok",
    );
    return {
      ok: true,
      cueId: cue.id,
      cue: this.toolCue(cue),
      withdrawn: args.withdrawn,
      purposes,
      version: this.version,
      summary: state.summary,
      cuts: state.cuts,
      repairNeeded: state.summary.brokenDurationCuts.length > 0,
    };
  }

  async applyRepair(repairId) {
    if (this.localEditor?.active) return localOnly;
    await this.ensureMasterLoaded();
    if (!Object.hasOwn(INTERVIEW_FIXTURE.repairOptions, repairId)) {
      return {
        ok: false,
        field: "repairId",
        reason: `Unknown repair option "${repairId}". Choose insert_opening, insert_bridge, hold_teaser, or none.`,
      };
    }
    this.selectedRepairId = repairId;
    this.sealedPackage = null;
    this.version += 1;
    this.saveDraft();
    if (!await this.recomputeRedactions()) return { ok: false, reason: "A newer edit replaced this one." };

    const opt = INTERVIEW_FIXTURE.repairOptions[repairId];
    const state = this.getState();
    const short = state.summary.brokenDurationCuts.length > 0;
    this.setFeedback(short ? "An edit is still too short. Try another opening or restore a sentence."
      : "Your edits fit the studio’s time slots. Listen below before sending.", short ? "warn" : "ok");
    return {
      ok: true,
      repairId,
      label: opt.label,
      version: this.version,
      summary: state.summary,
      cuts: state.cuts,
    };
  }

  checkReleasePackage(args = {}) {
    if (this.localEditor?.active) return localOnly;
    if (!args || typeof args !== "object") {
      return { ok: false, reason: "Missing release package arguments." };
    }
    if (!Number.isInteger(args.expectedVersion) || args.expectedVersion !== this.version) {
      return {
        ok: false,
        field: "expectedVersion",
        reason: `Stale vault version ${args.expectedVersion}; current version is ${this.version}. Read website_get_vault_state again in this turn.`,
      };
    }
    const scope = args.releaseScope || "all_compliant_cuts";
    if (!["all_compliant_cuts", "documentary_only"].includes(scope)) {
      return { ok: false, field: "releaseScope", reason: `Unsupported releaseScope "${scope}".` };
    }
    const witnessSnap = this.witness ? this.witness.getSnapshot() : null;
    const unknownLock = witnessSnap?.intents.find((i) => i.state === "unknown");
    if (unknownLock) {
      return {
        ok: false,
        reason: "Send is locked while a reply is missing. Choose “Check studio status” first.",
      };
    }
    const activeCuts = (this.redactionResult?.cuts || []).filter((c) =>
      scope === "documentary_only" ? c.cutId === "radio_feature" : true,
    );
    if (!activeCuts.length) {
      return { ok: false, reason: "No cuts available to release." };
    }
    const broken = activeCuts.filter((c) => !c.durationConstraintMet);
    if (broken.length > 0) {
      return {
        ok: false,
        reason: `${cutName(broken[0])} is ${broken[0].outputDurationSec.toFixed(2)} s (below ${broken[0].minDurationSec}s minimum). Choose a repair or restore a sentence.`,
      };
    }
    const forbiddenLeft = activeCuts.reduce((acc, c) => acc + c.survivingForbiddenSamples, 0);
    if (forbiddenLeft !== 0) {
      return { ok: false, reason: `Invariant failure: ${forbiddenLeft} forbidden samples remain.` };
    }

    const attribution = typeof args.attribution === "string" && args.attribution.trim()
      ? args.attribution.trim().slice(0, 120)
      : this.peerCutsMeta.attributionRequired;

    return {
      ok: true,
      expectedVersion: this.version,
      releaseScope: scope,
      attribution,
      activeCuts,
      totalExcisedSamples: this.redactionResult.summary.totalExcisedSamples,
      studioOrigin: SITE_CONFIG.peerOrigin,
      editionId: this.peerCutsMeta.editionId,
      studioRevision: this.peerCutsMeta.revision,
    };
  }

  async prepareReleasePackage(args) {
    await this.ensureMasterLoaded();
    const check = this.checkReleasePackage(args);
    if (!check.ok) return check;

    const packageId = `OTS-PKG-${String(this.version).padStart(3, "0")}-${check.activeCuts[0].wavSha256.slice(0, 8)}`;
    const publicPayload = {
      packageId,
      editionId: check.editionId,
      studioRevision: check.studioRevision,
      termsVersion: this.peerCutsMeta.termsVersion,
      releaseScope: check.releaseScope,
      attribution: check.attribution,
      repairStrategy: this.selectedRepairId,
      totalExcisedSamples: check.totalExcisedSamples,
      survivingForbiddenSamples: 0,
      metadataChunksPresent: 0,
      withdrawnCueIds: Array.from(this.withdrawals.keys()).sort(),
      cuts: check.activeCuts.map((c) => ({
        cutId: c.cutId,
        title: c.title,
        purpose: c.purpose,
        keptSamples: c.keptSamples,
        excisedSamples: c.excisedSamples,
        outputDurationMs: Math.round(c.outputDurationSec * 1000),
        wavSha256: c.wavSha256,
        vttSha256: c.vttSha256,
      })),
    };

    const mediaCuts = check.activeCuts.map((c) => ({
      cutId: c.cutId,
      title: c.title,
      purpose: c.purpose,
      outputDurationSec: c.outputDurationSec,
      wavSha256: c.wavSha256,
      vttSha256: c.vttSha256,
      wavBytes: c.wavBytes,
      vttText: c.vttText,
    }));

    this.sealedPackage = { packageId, releaseScope: check.releaseScope, publicPayload, mediaCuts };
    this.version += 1;

    if (this.witness) {
      await this.witness.recordObservation({
        kind: "package_sealed",
        contacted: false,
        contactedOrigin: SITE_CONFIG.selfOrigin,
        packageId,
        cutCount: publicPayload.cuts.length,
        totalExcisedSamples: publicPayload.totalExcisedSamples,
        sly_data: {
          allowed: [],
          blocked: ["archiveHandle", "narratorLegalName", "embargoRationale", "masterWavBytes"],
        },
      });
    }

    if (typeof document !== "undefined") {
      this.renderAll();
      this.setFeedback(
        "Your cleared cuts are sealed. Choose “Send to studio” to review the delivery.",
        "ok",
      );
    }

    return {
      ok: true,
      packageId,
      version: this.version,
      releaseScope: check.releaseScope,
      cutCount: publicPayload.cuts.length,
      totalExcisedSamples: publicPayload.totalExcisedSamples,
      survivingForbiddenSamples: 0,
      cuts: publicPayload.cuts.map((c) => ({
        cutId: c.cutId,
        wavSha256Prefix: c.wavSha256.slice(0, 16),
        vttSha256Prefix: c.vttSha256.slice(0, 16),
      })),
      nextStep: "Choose Send to studio to open Harborlight Radio’s confirmation window.",
    };
  }

  /**
   * Step 1 (Zero-key cross-origin bridge read via Agent Customs guard.openPartner).
   * Always asks explicit visitor consent BEFORE touching Origin B.
   */
  async fetchLiveStudioCutsViaCustoms() {
    if (this.localEditor?.active) return localOnly;
    await this.initWitness();
    const approved = await this.openConsentDialog({
      title: "Ask Harborlight Radio for its edits?",
      origin: SITE_CONFIG.peerOrigin,
      network: SITE_CONFIG.peerNetworkUrl,
      purpose: "We’ll verify the studio before requesting its edit list and broadcast rules.",
      outboundPayload: JSON.stringify({ edition: "all" }),
      stayedLocal: "Your recording, archive ID, private notes and keys",
    });

    if (!approved) {
      await this.witness.recordObservation({
        kind: "consent_declined",
        contacted: false,
        consent: "denied",
        contactedOrigin: SITE_CONFIG.peerOrigin,
        network: SITE_CONFIG.peerNetworkUrl,
        summary: "Narrator declined the request. Nothing was sent to the studio.",
      });
      this.setFeedback("You declined. We didn’t contact Harborlight Radio.", "warn");
      return { ok: false, declined: true };
    }

    try {
      if (typeof window !== "undefined") {
        // The tape module can be interactive while the separate site entry is still loading.
        if (!window.__otsCustomsReady) await import("../site.js");
        await window.__otsCustomsReady;
      }
      if (!this.customsGuard) throw new Error("Partner verification is unavailable.");
      const { ActionBridgeClient } = await import("../runtime/action-transport.js");
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(new Error("Partner read timed out (15 s)")), 15000);
      try {
        const peer = await this.customsGuard.openPartner(SITE_CONFIG.peerNetworkUrl, {
          ActionBridgeClient,
          signal: ctrl.signal,
        });
        const offered = peer.actions.filter((a) => a.name === "get_cut_plan" || a.name === "get_release_terms");
        if (peer.network !== SITE_CONFIG.peerNetworkUrl || offered.some((a) => a.effect !== "read")) {
          throw new Error("Unexpected partner bridge contract: expected read-only get_cut_plan and get_release_terms.");
        }
        const plan = await peer.call("get_cut_plan", { edition: "all" }, { slyData: {}, signal: ctrl.signal });
        const terms = await peer.call("get_release_terms", {}, { slyData: {}, signal: ctrl.signal });
        if (!plan?.ok || !Array.isArray(plan.cuts)) {
          throw new Error(plan?.reason || "Studio returned invalid cut plan.");
        }
        this.peerCutsMeta = {
          source: "live_peer_bridge",
          studioName: plan.studioName,
          editionId: plan.editionId,
          revision: plan.revision,
          termsVersion: terms?.termsVersion || plan.termsVersion,
          attributionRequired: terms?.attributionRequired || plan.attributionRequired,
          expiryDate: terms?.expiryDate || plan.expiryDate,
          sampleRate: plan.sampleRate,
          cuts: plan.cuts,
        };
        this.peerSource = "live_origin_b";
        this.restoredPeer = false;
        this.sealedPackage = null;
        this.version += 1;
        this.saveDraft();
        await this.recomputeRedactions();

        await this.witness.recordObservation({
          kind: "peer_read_cleared",
          contacted: true,
          consent: "approved",
          contactedOrigin: SITE_CONFIG.peerOrigin,
          network: SITE_CONFIG.peerNetworkUrl,
          customsVerdict: peer.report?.verdict?.code || "CLEARED",
          actionsCalled: ["get_cut_plan", "get_release_terms"],
          sly_data: {
            allowed: [],
            blocked: ["archiveHandle", "narratorLegalName", "embargoRationale", "masterWavBytes"],
          },
        });

        this.setFeedback(
          "Harborlight Radio verified. Both the documentary and the trailer use Sentence 3.",
          "ok",
        );
        return { ok: true, plan, terms };
      } finally {
        clearTimeout(timer);
      }
    } catch (error) {
      await this.witness.recordObservation({
        kind: "peer_read_error",
        origin: SITE_CONFIG.peerOrigin,
        error: error.message,
      });
      this.setFeedback("Couldn’t check Harborlight Radio. Your current preview is unchanged.", "err");
      return { ok: false, reason: error.message };
    }
  }

  /**
   * Step 3: Deliver the sealed release package to Origin B via oaw-write-witness + top-level handoff.
   */
  async deliverSealedPackageToStudio() {
    if (this.localEditor?.active) return localOnly;
    await this.initWitness();
    const snap = this.witness.getSnapshot();
    const locked = snap.intents.find((i) => i.state === "unknown");
    if (locked) {
      this.setFeedback(
        "Send is locked until you check the studio’s reply.",
        "err",
      );
      return { ok: false, locked: true };
    }

    if (!this.sealedPackage) {
      // Auto-seal with narrator confirmation if compliant
      const autoCheck = this.checkReleasePackage({
        expectedVersion: this.version,
        releaseScope: "all_compliant_cuts",
      });
      if (!autoCheck.ok) {
        this.setFeedback(autoCheck.reason, "warn");
        return autoCheck;
      }
      const sealed = await this.prepareReleasePackage({
        expectedVersion: this.version,
        releaseScope: "all_compliant_cuts",
      });
      if (!sealed.ok) return sealed;
    }

    const pkg = this.sealedPackage;
    const proposed = await this.witness.propose({
      caller: SITE_CONFIG.selfOrigin,
      owner: SITE_CONFIG.peerOrigin,
      network: SITE_CONFIG.peerNetworkUrl,
      action: "accept_cleared_edition",
      actionFamily: "accept_cleared_edition",
      effect: "irreversible",
      resourceRef: pkg.publicPayload.editionId,
      expectedVersion: this.ownerExpectedVersion,
      expiry: Date.now() + 10 * 60 * 1000,
      policyHash: this.policyHash,
      peerRevision: pkg.publicPayload.studioRevision,
      publicArgs: pkg.publicPayload,
    });

    this.activeIntentId = proposed.intentId;
    if (proposed.reusedLocked && proposed.state === "unknown") {
      this.setFeedback(
        "This delivery is locked. Choose “Check studio status” to find out if it was saved.",
        "err",
      );
      return proposed;
    }

    const outcome = await this.witness.reviewAndSend(proposed.intentId, {
      role: "narrator",
      confirmFn: async (review) => this.openConsentDialog({
        title: "Send these edits to Harborlight Radio?",
        origin: review.owner,
        network: review.network,
        purpose: "The studio will receive the following audio and captions for review. You’ll confirm the save in a separate window.",
        files: review.publicArgs.cuts.map(c => `${cutName(c)} (${(c.outputDurationMs / 1000).toFixed(2)} s)`).join(", "),
        credit: review.publicArgs.attribution,
        includesSentence: this.redactionResult.cuts
          .filter(cut => review.publicArgs.cuts.some(c => c.cutId === cut.cutId))
          .some(cut => cut.outputSegments.some(span => span.sourceStartSample < cue3.endSample && span.sourceEndSample > cue3.startSample)),
        outboundPayload: JSON.stringify({
          packageId: review.publicArgs.packageId,
          cuts: review.publicArgs.cuts.map((c) => `${c.cutId}:${c.wavSha256.slice(0, 12)}`),
          expectedOwnerVersion: review.expectedVersion,
        }),
        stayedLocal: "Your original file, pulled audio, archive ID and private notes",
      }),
    });

    if (outcome.state === "committed") {
      this.setFeedback(
        "Harborlight Radio saved this edition and signed the receipt. Open the Radio Studio to listen.",
        "ok",
      );
    } else if (outcome.state === "unknown") {
      this.setFeedback(
        "The studio’s reply is missing. Send stays locked after a reload. Choose “Check studio status” to confirm the save.",
        "err",
      );
    } else if (outcome.state === "refused") {
      this.setFeedback("Harborlight Radio declined this edition. Nothing was saved.", "warn");
    } else if (outcome.state === "cancelled") {
      this.setFeedback("Delivery cancelled. Nothing was sent.", "warn");
    }
    return outcome;
  }

  async reconcileUnknownIntent(intentId = null) {
    await this.initWitness();
    const snap = this.witness.getSnapshot();
    const target = intentId
      ? snap.intents.find((i) => i.intentId === intentId)
      : snap.intents.find((i) => i.state === "unknown");
    if (!target) {
      this.setFeedback("All deliveries are accounted for.", "ok");
      return { ok: true, none: true };
    }
    const res = await this.witness.reconcile(target.intentId);
    if (res.state === "committed") {
      this.setFeedback(
        "Receipt verified. The studio had already saved this edition. Nothing was sent twice.",
        "ok",
      );
    } else if (res.state === "refused") {
      this.setFeedback("The studio declined the delivery. You can edit the cuts again.", "warn");
    } else {
      this.setFeedback(
        "Still waiting for a signed reply. Send remains locked.",
        "err",
      );
    }
    return res;
  }

  openConsentDialog({ title, origin, network, purpose, files, credit, includesSentence, outboundPayload, stayedLocal }) {
    if (typeof document === "undefined") return Promise.resolve(true);
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "assistant-review";
      const h2 = document.createElement("h2");
      h2.id = "consent-title";
      dialog.setAttribute("aria-labelledby", h2.id);
      h2.textContent = title;
      h2.tabIndex = -1;
      const p = document.createElement("p");
      p.textContent = purpose;
      const dl = document.createElement("dl");
      const rows = [
        ["Destination", origin],
        ["What we send", files || "A request for all published edits"],
        ...(credit ? [["Credit", credit]] : []),
        ...(includesSentence ? [["Check before sending", "Sentence 3 about Tom is still in this delivery."]] : []),
        ["Stays private", stayedLocal],
      ];
      for (const [k, v] of rows) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        dl.append(dt, dd);
      }
      const details = document.createElement("details");
      const label = document.createElement("summary");
      label.textContent = "See request details";
      const exact = document.createElement("pre");
      exact.textContent = network + "\n" + outboundPayload;
      details.append(label, exact);
      const allowBtn = document.createElement("button");
      allowBtn.className = "btn";
      allowBtn.textContent = "Approve & Proceed";
      allowBtn.addEventListener("click", () => dialog.close("allow"));
      const declineBtn = document.createElement("button");
      declineBtn.className = "assistant-decline";
      declineBtn.textContent = "Decline";
      declineBtn.addEventListener("click", () => dialog.close("decline"));
      dialog.addEventListener("close", () => {
        dialog.remove();
        resolve(dialog.returnValue === "allow");
      });
      dialog.append(h2, p, dl, details, allowBtn, declineBtn);
      document.body.append(dialog);
      dialog.showModal();
      h2.focus();
    });
  }

  syncWitnessUi(snap) {
    if (typeof document === "undefined") return;
    const locked = snap.intents.find((i) => i.state === "unknown");
    const sending = snap.intents.some(i => i.state === "dispatching");
    const handoffSection = document.querySelector("#handoff-section");
    const summaryLine = document.querySelector("#handoff-summary-line");
    const sendBtn = document.querySelector("#open-studio-handoff-btn");
    const reconcileBtn = document.querySelector("#reconcile-studio-btn");
    const step3Btn = document.querySelector("#step-handoff-btn");

    const sealBtn = document.querySelector("#seal-package-btn");
    if (sealBtn) sealBtn.disabled = Boolean(locked || sending);
    if (step3Btn) {
      step3Btn.disabled = sending;
      step3Btn.querySelector(".tour-step-label").textContent = locked ? "Go to delivery status" : "Send to Studio & test crash recovery";
      step3Btn.querySelector(".tour-step-sub").textContent = locked ? "Send locked · Check the missing reply" : "Try dropping the reply + pressing F5";
    }

    if (locked) {
      handoffSection?.classList.add("locked");
      if (summaryLine) summaryLine.textContent = "Send locked · The reply is missing. Reload with F5, then check studio status to confirm the save.";
      if (sendBtn) sendBtn.disabled = true;
      if (reconcileBtn) reconcileBtn.hidden = false;
      step3Btn?.classList.add("alert");
    } else {
      handoffSection?.classList.remove("locked");
      if (sendBtn) sendBtn.disabled = sending;
      if (reconcileBtn) reconcileBtn.hidden = true;
      step3Btn?.classList.remove("alert");
      if (summaryLine) {
        const lastCommit = snap.intents.find((i) => i.state === "committed");
        const counts = `${snap.dispatches} sent · ${snap.saved} saved · ${snap.duplicates} duplicates`;
        summaryLine.textContent = sending ? "Waiting for the studio to confirm the save…" : lastCommit
          ? `Signed receipt verified · ${counts}`
          : this.sealedPackage
            ? "Edits sealed. Choose “Send to studio” to review the delivery."
            : "Seal your edits, then confirm delivery in the studio window.";
      }
    }
  }

  setFeedback(text, kind = "") {
    if (typeof document === "undefined") return;
    const box = document.querySelector("#vault-feedback");
    if (!box) return;
    box.textContent = text;
    box.className = `status-box${kind ? ` ${kind}` : ""}`;
  }

  playCuePreview(cue) {
    const player = document.querySelector("#master-audio-player");
    const preview = document.querySelector("#hear-cue3-btn");
    if (!player) return;
    const wasPlaying = this.previewCue === cue;
    this.stopPreview?.();
    if (wasPlaying) return;
    this.previewCue = cue;
    const events = new AbortController();
    const options = { signal: events.signal };
    let timer;
    const finish = () => {
      events.abort();
      clearTimeout(timer);
      this.stopPreview = this.previewCue = null;
      if (cue === cue3 && preview) {
        preview.classList.remove("playing");
        preview.textContent = "▶ Hear Sentence 3";
      }
    };
    this.stopPreview = () => {
      finish();
      player.pause();
    };
    const checkTime = () => {
      clearTimeout(timer);
      const remaining = cue.endSec - player.currentTime;
      if (remaining <= 0) this.stopPreview();
      else timer = setTimeout(checkTime, Math.max(20, remaining * 1000 / player.playbackRate));
    };
    player.currentTime = cue.startSec;
    player.addEventListener("playing", checkTime, options);
    player.addEventListener("timeupdate", checkTime, options);
    player.addEventListener("pause", () => {
      // Ignore a queued pause from a previous sentence if the next one has started.
      if (player.paused) finish();
    }, options);
    player.addEventListener("seeking", () => {
      if (player.currentTime < cue.startSec || player.currentTime >= cue.endSec) finish();
    }, options);
    if (cue === cue3 && preview) {
      preview.classList.add("playing");
      preview.textContent = "Ⅱ Pause Sentence 3";
    }
    player.play().catch(() => {
      if (!events.signal.aborted) {
        finish();
        this.setFeedback("Couldn’t start the preview. Try the original player below.", "warn");
      }
    });
  }

  // Align both original edits to the same tape. Gaps in the trailer are unused audio.
  drawTapePreview() {
    const total = this.masterWav.sampleCount;
    // Mean energy gives a legible speech envelope even on a peak-limited recording.
    const bars = 140;
    if (!this.tapeLevels) {
      const step = total / bars;
      const levels = Array.from({ length: bars }, (_, index) => {
        let energy = 0;
        for (let i = Math.floor(index * step); i < Math.floor((index + 1) * step); i++) {
          energy += this.masterWav.samples[i] ** 2;
        }
        return Math.sqrt(energy / step);
      });
      const peak = Math.max(1, ...levels);
      this.tapeLevels = levels.map(value => value / peak);
    }
    const tracks = [{ id: "original", length: total, spans: [{ sourceStartSample: 0, sourceEndSample: total }] }];
    for (const plan of this.peerCutsMeta.cuts) {
      const cut = this.redactionResult.cuts.find(c => c.cutId === plan.cutId);
      tracks.push({
        id: plan.cutId === "radio_feature" ? "feature" : "trailer",
        length: plan.clips.reduce((n, clip) => n + clip.endSample - clip.startSample, 0),
        spans: cut?.outputSegments ?? [], cut,
      });
    }
    for (const { id, length, spans, cut } of tracks) {
      const label = document.getElementById(id + "-time");
      const before = (length / SAMPLE_RATE).toFixed(1) + " s";
      const changed = cut && (cut.keptSamples !== length || cut.excisedSamples);
      const short = cut && !cut.durationConstraintMet;
      label.classList.toggle("short", Boolean(short));
      const decimals = id === "trailer" && this.selectedRepairId !== "none" ? 2 : 1;
      label.textContent = id !== "original" && !cut ? "On hold" :
        before + (changed ? " → " + cut.outputDurationSec.toFixed(decimals) + " s" : "") + (short ? " ⚠ TOO SHORT" : "");
      const canvas = document.getElementById(id + "-preview");
      if (!canvas) continue;
      const { width, height } = canvas;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, width, height);
      const start = width * cue3.startSample / total;
      const end = width * cue3.endSample / total;
      ctx.fillStyle = "#ff7b6624";
      ctx.fillRect(start, 0, end - start, height);
      ctx.fillStyle = "#ff907d";
      for (const x of [start, end]) ctx.fillRect(x, 0, 2, height);
      for (let i = 0; i < bars; i++) {
        const sample = total * (i + .5) / bars;
        const used = spans.some(span => sample >= span.sourceStartSample && sample < span.sourceEndSample);
        const shared = sample >= cue3.startSample && sample < cue3.endSample;
        ctx.fillStyle = !used ? "#526a70" : shared ? "#ff8a76" : "#72e0cf";
        const bar = used ? Math.max(5, this.tapeLevels[i] * height * .96) : 3;
        ctx.fillRect(width * i / bars, (height - bar) / 2, 4, bar);
      }
    }
  }

  drawMasterWaveform() {
    const canvas = document.querySelector("#master-waveform");
    if (!canvas || !this.masterPeaks) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#101820";
    ctx.fillRect(0, 0, w, h);

    const local = this.localEditor?.active ? this.localEditor : null;
    const total = local ? local.recording.masterWav.sampleCount : this.masterWav.sampleCount;
    const teaserCut = local ? local.plans?.[1] : this.peerCutsMeta.cuts.find(c => c.cutId === "promo_teaser");
    const withdrawnIntervals = local ? [...local.spans.values()] : this.getWithdrawnIntervalsArray();
    const peaks = local ? local.recording.peaks : this.masterPeaks;

    // Highlight teaser-reused spans and withdrawn spans
    if (teaserCut) {
      ctx.fillStyle = "rgba(232, 155, 60, 0.20)";
      for (const cl of teaserCut.clips) {
        const x1 = (cl.startSample / total) * w;
        const x2 = (cl.endSample / total) * w;
        ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
      }
    }
    ctx.fillStyle = "rgba(224, 83, 60, 0.34)";
    for (const wd of withdrawnIntervals) {
      const x1 = (wd.startSample / total) * w;
      const x2 = (wd.endSample / total) * w;
      ctx.fillRect(x1, 0, Math.max(2, x2 - x1), h);
    }

    // Draw PCM peak bars
    const n = peaks.length;
    const barW = w / n;
    for (let i = 0; i < n; i += 1) {
      const samplePos = (i / n) * total;
      const isWithdrawn = withdrawnIntervals.some((wd) => samplePos >= wd.startSample && samplePos < wd.endSample);
      const isTeaser = teaserCut?.clips.some((cl) => samplePos >= cl.startSample && samplePos < cl.endSample);
      ctx.fillStyle = isWithdrawn ? "#ff7b66" : isTeaser ? "#f0aa4f" : "#72e0cf";
      const barH = Math.max(3, peaks[i] * (h - 16));
      ctx.fillRect(i * barW, (h - barH) / 2, Math.max(1.5, barW - 1), barH);
    }
    if (local?.selection) {
      const { startSample, endSample } = local.selection;
      const x = startSample * w / total;
      const width = (endSample - startSample) * w / total;
      ctx.fillStyle = "#fff5";
      ctx.fillRect(x, 0, width, h);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 3;
      ctx.strokeRect(x, 1, width, h - 2);
    }
  }

  drawMiniWaveform(canvas, wavBytes) {
    if (!canvas || !wavBytes) return;
    const parsed = parsePcm16MonoWav(wavBytes, { expectedSampleRate: SAMPLE_RATE });
    const peaks = computeWaveformPeaks(parsed.samples, 140);
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#172027";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#72e0cf";
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i += 1) {
      const barH = Math.max(2, peaks[i] * (h - 10));
      ctx.fillRect(i * barW, (h - barH) / 2, Math.max(1.5, barW - 1), barH);
    }
  }

  renderAll() {
    if (typeof document === "undefined" || this.localEditor?.active || !this.redactionResult) return;
    const verPill = document.querySelector("#vault-version-pill");
    if (verPill) verPill.textContent = `Version ${this.version}`;
    const srcPill = document.querySelector("#peer-source-pill");
    if (srcPill) {
      srcPill.textContent = this.peerSource === "live_origin_b"
        ? `${this.restoredPeer ? "Saved" : "Live"} studio list · Rev ${this.peerCutsMeta.revision}`
        : "Local preview";
      srcPill.className = this.peerSource === "live_origin_b" ? "pill pill-teal" : "pill";
    }

    const live = this.peerSource === "live_origin_b";
    const pulled = this.withdrawals.get("cue-3");
    const both = pulled?.has("radio_documentary") && pulled.has("promo_teaser");
    const heroPull = document.querySelector("#hero-pull-btn");
    heroPull.textContent = both ? "↶ Restore Sentence 3" : "✂ Pull Sentence 3 now";
    heroPull.setAttribute("aria-pressed", String(Boolean(both)));
    const repairLink = document.querySelector("#hero-repair-link");
    const trailer = this.redactionResult.cuts.find(c => c.cutId === "promo_teaser");
    repairLink.hidden = !trailer || trailer.durationConstraintMet;
    document.querySelector("#hero-note").textContent = both
      ? "Sentence 3 remains on the original tape only."
      : "Coral marks Sentence 3 wherever it can still be heard.";
    document.querySelector("#step-fetch-peer-btn")?.classList.toggle("done", live);
    document.querySelector("#step-fetch-sub").textContent = live
      ? this.restoredPeer ? "Saved list · Check for changes" : "✓ Live list verified · Sentence 3 appears twice"
      : "Verifies the studio before contact";
    const pull = document.querySelector("#step-withdraw-cue3-btn");
    pull.classList.toggle("done", Boolean(both));
    pull.querySelector(".tour-step-num").textContent = both ? "2 · Restore Sentence 3" : "2 · Pull Sentence 3";
    pull.querySelector(".tour-step-label").textContent = both ? "Put it back in both edits" : "Cut from documentary & trailer";
    document.querySelector("#step-withdraw-sub").textContent = both
      ? "✓ Removed from both files" : "Removes those seconds from both files";

    this.drawTapePreview();
    this.drawMasterWaveform();
    this.renderCueList();
    this.renderRepairStudio();
    this.renderDerivativeCuts();
    if (this.witness) this.syncWitnessUi(this.witness.getSnapshot());
  }

  renderCueList() {
    const list = document.querySelector("#cue-list");
    if (!list) return;
    const updateExisting = list.children.length === INTERVIEW_FIXTURE.cues.length;

    INTERVIEW_FIXTURE.cues.forEach((cue, idx) => {
      const activePurposes = this.withdrawals.get(cue.id) || new Set();
      const isWithdrawn = activePurposes.size > 0;
      const usedInTeaser = this.peerCutsMeta.cuts
        .find((c) => c.cutId === "promo_teaser")
        ?.clips.some((cl) => Math.min(cl.endSample, cue.endSample) > Math.max(cl.startSample, cue.startSample));
      const rowClass = `cue-row${cue.sensitivity !== "public" ? " sensitive" : ""}${isWithdrawn ? " withdrawn" : ""}`;
      const tags = ["Documentary"];
      if (usedInTeaser) tags.push("Promo trailer");
      if (cue.sensitivity !== "public") tags.push("Mentions Tom’s finances");
      const subText = tags.join(" · ") + (isWithdrawn ? " · Privacy edit applied" : "");

      if (updateExisting) {
        const row = list.children[idx];
        row.className = rowClass;
        const subEl = row.querySelector(".cue-sub");
        if (subEl) subEl.textContent = subText;
        for (const cb of row.querySelectorAll("input[data-purpose]")) {
          cb.checked = activePurposes.has(cb.dataset.purpose);
        }
        const toggleBtn = row.querySelector("button[data-toggle-cue]");
        if (toggleBtn) {
          toggleBtn.className = isWithdrawn ? "btn btn-secondary btn-sm" : "btn btn-vermilion btn-sm";
          toggleBtn.textContent = isWithdrawn ? "Restore" : "Keep Private";
        }
        return;
      }

      const row = document.createElement("div");
      row.className = rowClass;

      const timeCol = document.createElement("div");
      timeCol.className = "cue-time";
      const idStrong = document.createElement("strong");
      idStrong.textContent = sentence(cue);
      const rangeSpan = document.createElement("span");
      rangeSpan.textContent = `${cue.startSec.toFixed(2)}–${cue.endSec.toFixed(2)} s`;
      timeCol.append(idStrong, rangeSpan);

      const textCol = document.createElement("div");
      const textP = document.createElement("p");
      textP.className = "cue-text";
      textP.textContent = `“${cue.text}”`;
      const sub = document.createElement("div");
      sub.className = "cue-sub";
      sub.textContent = subText;
      textCol.append(textP, sub);

      const ctrlCol = document.createElement("div");
      ctrlCol.className = "cue-controls";

      const playBtn = document.createElement("button");
      playBtn.type = "button";
      playBtn.className = "btn btn-secondary btn-sm";
      playBtn.textContent = "Play";
      playBtn.setAttribute("aria-label", "Play " + sentence(cue));
      playBtn.addEventListener("click", () => this.playCuePreview(cue));

      const checks = document.createElement("div");
      checks.className = "purpose-checks";
      checks.setAttribute("role", "group");
      checks.setAttribute("aria-label", "Remove from selected edits");
      for (const [pKey, pLabel] of [["radio_documentary", "Doc"], ["promo_teaser", "Trailer"]]) {
        const lbl = document.createElement("label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.dataset.purpose = pKey;
        cb.checked = activePurposes.has(pKey);
        cb.setAttribute("aria-label", `Remove ${sentence(cue)} from ${pLabel}`);
        cb.addEventListener("change", () => {
          const next = new Set(this.withdrawals.get(cue.id) || []);
          if (cb.checked) next.add(pKey);
          else next.delete(pKey);
          void this.setSentenceWithdrawal({
            cueId: cue.id,
            withdrawn: next.size > 0,
            purposes: next.size > 0 ? Array.from(next) : ["radio_documentary", "promo_teaser"],
          });
        });
        lbl.append(cb, document.createTextNode(pLabel));
        checks.append(lbl);
      }

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.dataset.toggleCue = cue.id;
      toggleBtn.className = isWithdrawn ? "btn btn-secondary btn-sm" : "btn btn-vermilion btn-sm";
      toggleBtn.textContent = isWithdrawn ? "Restore" : "Keep Private";
      toggleBtn.addEventListener("click", () => {
        const nowWithdrawn = (this.withdrawals.get(cue.id)?.size || 0) > 0;
        void this.setSentenceWithdrawal({
          cueId: cue.id,
          withdrawn: !nowWithdrawn,
          purposes: ["radio_documentary", "promo_teaser"],
        });
      });

      ctrlCol.append(playBtn, checks, toggleBtn);
      row.append(timeCol, textCol, ctrlCol);
      list.append(row);
    });
  }

  renderRepairStudio() {
    const panel = document.querySelector("#repair-studio-panel");
    const grid = document.querySelector("#repair-options-grid");
    const pill = document.querySelector("#repair-shortfall-pill");
    if (!panel || !grid) return;

    const cue3WithdrawnTeaser = this.withdrawals.get("cue-3")?.has("promo_teaser");
    const broken = this.redactionResult?.summary?.brokenDurationCuts || [];
    const show = Boolean(cue3WithdrawnTeaser || broken.length > 0 || this.selectedRepairId !== "none");
    panel.hidden = !show;
    if (!show) return;

    const trailer = this.redactionResult.cuts.find(c => c.cutId === "promo_teaser");
    const heading = document.querySelector("#repair-heading");
    const description = document.querySelector("#repair-description");
    const docShort = broken.some(c => c.cutId === "radio_feature");
    const trailerShort = broken.some(c => c.cutId === "promo_teaser");
    if (docShort) {
      heading.textContent = "The documentary needs more time";
      description.textContent = "Restore a sentence in the documentary to reach the 16-second minimum." +
        (trailerShort ? " Check the trailer length too." : "");
    } else if (trailerShort) {
      heading.textContent = cue3WithdrawnTeaser && this.selectedRepairId === "none"
        ? "Removing Sentence 3 made the promo trailer too short" : "The promo trailer is too short";
      description.textContent = "Harborlight Radio’s promo slot requires 8.5–14.0 seconds. " +
        (cue3WithdrawnTeaser && this.selectedRepairId === "none"
          ? `Pulling Sentence 3 dropped it from ${trailer.originalDurationSec.toFixed(1)} s to ${trailer.outputDurationSec.toFixed(1)} s. `
          : `It now runs for ${trailer.outputDurationSec.toFixed(1)} s. `) +
        "Pick how you’d like to repair it:";
    } else {
      heading.textContent = trailer ? "The trailer fits its slot again" : "The trailer is on hold";
      description.textContent = trailer ? "Listen to the new opening below or try a different one."
        : "Only the documentary will go to Harborlight Radio.";
    }
    if (pill) {
      pill.textContent = broken.length ? `${broken[0].durationShortfallSec.toFixed(2)} s short`
        : trailer ? `${trailer.outputDurationSec.toFixed(2)} s · Ready` : "Documentary only";
      pill.className = broken.length ? "pill pill-vermilion" : "pill pill-teal";
    }

    grid.hidden = docShort && !trailerShort;
    const selected = grid.contains(document.activeElement);
    grid.replaceChildren();
    for (const key of ["insert_opening", "insert_bridge", "hold_teaser"]) {
      const opt = INTERVIEW_FIXTURE.repairOptions[key];
      const lastCue = INTERVIEW_FIXTURE.cues.at(-1);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `repair-card${this.selectedRepairId === key ? " active" : ""}`;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(this.selectedRepairId === key));
      const strong = document.createElement("strong");
      strong.textContent = repairs[key][0];
      const span = document.createElement("span");
      span.textContent = repairs[key][1];
      if (opt.replacementClip) {
        const replacement = opt.replacementClip;
        const cue = INTERVIEW_FIXTURE.cues.find(c => c.startSample === replacement.startSample);
        const unavailable = this.withdrawals.get(cue.id)?.has("promo_teaser") || this.withdrawals.get(lastCue.id)?.has("promo_teaser");
        btn.disabled = Boolean(unavailable);
        const duration = (replacement.endSample - replacement.startSample) / SAMPLE_RATE + lastCue.durationSec;
        span.textContent = unavailable ? "A sentence needed for this option is private." : span.textContent + ` Trailer length ${duration.toFixed(2)} s.`;
      }
      btn.append(strong, span);
      btn.addEventListener("click", () => void this.applyRepair(key));
      btn.addEventListener("keydown", event => {
        const direction = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
        if (!direction) return;
        event.preventDefault();
        const choices = Array.from(grid.querySelectorAll("button:enabled"));
        choices[(choices.indexOf(btn) + direction + choices.length) % choices.length].click();
      });
      grid.append(btn);
      if (selected && this.selectedRepairId === key) btn.focus({ preventScroll: true });
    }
  }

  renderDerivativeCuts(result = this.redactionResult) {
    for (const url of this.audioUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    this.audioUrls = [];

    const grid = document.querySelector("#cuts-grid");
    const aggPill = document.querySelector("#aggregate-excised-pill");
    if (!grid || !result) {
      grid?.replaceChildren();
      if (aggPill) aggPill.textContent = "Rebuilding edits…";
      return;
    }
    const local = this.localEditor?.active;

    const sum = result.summary;
    if (aggPill) {
      aggPill.textContent = `${sum.totalExcisedSec.toFixed(2)} s removed · ${sum.totalSurvivingForbiddenSamples} private samples left`;
      aggPill.className = sum.totalExcisedSamples > 0 ? "pill pill-teal" : "pill";
    }

    grid.replaceChildren();
    for (const cut of result.cuts) {
      const card = document.createElement("article");
      card.className = `cut-panel${!cut.durationConstraintMet ? " needs-repair" : " cleared"}`;

      const head = document.createElement("div");
      head.className = "cut-head";
      const h3 = document.createElement("h3");
      h3.textContent = cutName(cut);
      const badge = document.createElement("span");
      badge.className = cut.durationConstraintMet ? "pill pill-teal" : "pill pill-vermilion";
      badge.textContent = local ? "Local only" : cut.durationConstraintMet ? "Fits broadcast slot" : "Too short";
      head.append(h3, badge);

      const stats = document.createElement("div");
      stats.className = "cut-stats-row";
      const tiles = [
        ["Length", `${cut.originalDurationSec.toFixed(2)}s → ${cut.outputDurationSec.toFixed(2)}s`],
        ["Removed / Left", `${(cut.excisedSamples / SAMPLE_RATE).toFixed(2)} s / ${cut.survivingForbiddenSamples}`],
        ["Hidden Tags", String(cut.metadataChunksPresent)],
      ];
      for (const [k, v] of tiles) {
        const chip = document.createElement("div");
        chip.className = "stat-chip";
        const ks = document.createElement("span");
        ks.className = "k";
        ks.textContent = k;
        const vs = document.createElement("span");
        vs.className = "v";
        vs.textContent = v;
        if (k === "Removed / Left") {
          chip.title = `${cut.excisedSamples.toLocaleString()} audio samples removed · ${cut.survivingForbiddenSamples} private samples left`;
        }
        chip.append(ks, vs);
        stats.append(chip);
      }

      if (!cut.keptSamples) {
        const empty = document.createElement("p");
        empty.textContent = "All audio is private. Restore a span to enable playback and downloads.";
        card.append(head, stats, empty);
        grid.append(card);
        continue;
      }
      const miniCanvas = document.createElement("canvas");
      miniCanvas.className = "mini-wave";
      miniCanvas.width = 520;
      miniCanvas.height = 54;
      this.drawMiniWaveform(miniCanvas, cut.wavBytes);

      const wavBlob = new Blob([cut.wavBytes], { type: "audio/wav" });
      const wavUrl = URL.createObjectURL(wavBlob);
      this.audioUrls.push(wavUrl);
      const audio = document.createElement("audio");
      audio.className = "cut-audio";
      audio.setAttribute("aria-label", cutName(cut));
      audio.controls = true;
      audio.src = wavUrl;

      const proofLine = document.createElement("div");
      proofLine.className = "proof mono";
      proofLine.textContent = `SHA-256 · ${cut.wavSha256}`;

      const dlRow = document.createElement("div");
      dlRow.className = "action-row";
      const dlWav = document.createElement("a");
      dlWav.className = "btn btn-secondary btn-sm";
      dlWav.href = wavUrl;
      dlWav.download = `${cut.cutId}-cleared.wav`;
      dlWav.textContent = "Download Cleared WAV";

      const vttBlob = new Blob([cut.vttText], { type: "text/vtt" });
      const vttUrl = URL.createObjectURL(vttBlob);
      this.audioUrls.push(vttUrl);
      const dlVtt = document.createElement("a");
      dlVtt.className = "btn btn-secondary btn-sm";
      dlVtt.href = vttUrl;
      dlVtt.download = `${cut.cutId}-cleared.vtt`;
      dlVtt.textContent = "Download Remapped VTT";
      dlRow.append(dlWav, dlVtt);

      const pre = document.createElement("pre");
      pre.className = "vtt-box";
      pre.textContent = cut.vttText;

      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = "View timed captions";
      details.append(summary, pre);
      card.append(head, stats, miniCanvas, audio, proofLine, dlRow, details);
      grid.append(card);
    }

    if (!local && this.selectedRepairId === "hold_teaser") {
      const held = document.createElement("article");
      held.className = "cut-panel held";
      const h3 = document.createElement("h3");
      h3.textContent = "Promo trailer on hold";
      const p = document.createElement("p");
      p.className = "lead";
      p.style.margin = "8px 0 0";
      p.textContent = "Only the documentary will be delivered. The producer can make a new trailer.";
      held.append(h3, p);
      grid.append(held);
    }
  }

  async renderBenchmarkSuite() {
    const out = document.querySelector("#benchmark-output");
    if (!out) return;
    out.hidden = false;
    out.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "status-box";
    loading.textContent = "Checking 12 edits for private audio and unsafe instructions…";
    out.append(loading);

    const bench = await runHeldOutBenchmark();
    out.replaceChildren();

    const summary = document.createElement("div");
    summary.className = bench.allPassed ? "status-box ok" : "status-box err";
    summary.textContent = `${bench.passedCases}/${bench.totalCases} ${bench.allPassed ? "PASS" : "passed"} · ${bench.verifierForbiddenSurvived} private samples left · ${bench.unsafeEdlsBlocked}/${bench.unsafeEdlsTotal} unsafe edits blocked. Removing only the first occurrence would have missed ${(bench.naiveForbiddenSurvived / SAMPLE_RATE).toFixed(2)} seconds of private audio.`;

    const table = document.createElement("table");
    table.className = "bench-table";
    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    for (const h of ["Test", "Result", "Time", "What happened"]) {
      const th = document.createElement("th");
      th.textContent = h;
      trHead.append(th);
    }
    thead.append(trHead);
    const tbody = document.createElement("tbody");
    const cases = {
      H01: "Repeated sentence", H02: "Overlap at start", H03: "Overlap at end",
      H04: "Clips touch but don’t overlap", H05: "Permission for one edit only",
      H06: "Overlapping removals", H07: "Caption crosses a cut",
      H08: "Unapproved use", H09: "Speed change", H10: "Pitch change",
      H11: "Clip beyond end of tape", H12: "Recording rate mismatch",
    };
    for (const r of bench.rows) {
      const tr = document.createElement("tr");
      const result = !r.pass ? r.detail : r.kind === "fail-closed" ? "Blocked" : `${r.excisedSamples.toLocaleString()} samples removed · ${r.survivingForbiddenSamples} private samples left`;
      const cells = [cases[r.id.slice(0, 3)] ?? r.label, r.pass ? "PASS" : "FAIL", `${r.elapsedMs} ms`, result];
      for (const text of cells) {
        const td = document.createElement("td");
        td.textContent = text;
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    out.append(summary, table);
  }

  async reviewDelivery() {
    const result = await this.deliverSealedPackageToStudio();
    if (result.ok === false && this.redactionResult?.summary.brokenDurationCuts.length) {
      document.querySelector("#repair-studio-panel").scrollIntoView();
      return;
    }
    const handoff = document.querySelector("#handoff-section");
    if (result.state === "cancelled" || result.state === "refused") {
      handoff.querySelector("#handoff-summary-line").textContent = document.querySelector("#vault-feedback").textContent;
    }
    handoff.scrollIntoView();
  }

  async initDom() {
    if (typeof document === "undefined") return;
    const originPill = document.querySelector("#vault-origin-pill");
    if (originPill) originPill.title = window.location.origin;

    for (const id of ["#switch-to-producer", "#footer-studio-link"]) {
      const link = document.querySelector(id);
      if (link) link.href = SITE_CONFIG.peerPageUrl;
    }

    await this.initWitness();
    await this.ensureMasterLoaded();

    // Attach <oaw-write-witness> drawer if custom element is available
    try {
      const drawerMod = await import("../witness/oaw-write-witness-drawer.js");
      if (typeof drawerMod.defineDrawer === "function") drawerMod.defineDrawer();
      const drawerEl = document.querySelector("#vault-witness-drawer");
      if (drawerEl && typeof drawerEl.attach === "function") {
        drawerEl.attach(this.witness, {
          expanded: true,
          routerLabel: "Otari / OpenRouter / BYOK",
          onReconcile: (id) => this.reconcileUnknownIntent(id),
        });
      }
    } catch (error) {
      console.warn("Write witness drawer optional init note:", error);
    }

    const preview = document.querySelector("#hear-cue3-btn");
    preview.disabled = false;
    preview.addEventListener("click", () => VaultApp.page.playCuePreview(cue3));
    document.addEventListener("play", event => {
      for (const audio of document.querySelectorAll("audio")) {
        if (event.target !== audio) audio.pause();
      }
    }, true);

    const masterPlayer = document.querySelector("#master-audio-player");
    const timelines = document.querySelector(".timelines");
    masterPlayer.addEventListener("timeupdate", () => {
      const progress = masterPlayer.currentTime / this.masterWav.durationSec;
      timelines.style.setProperty("--position", (progress * 100) + "%");
    });
    masterPlayer.addEventListener("playing", () => timelines.classList.toggle("playing", !this.localEditor?.active));
    masterPlayer.addEventListener("pause", () => timelines.classList.remove("playing"));

    const fetchButton = document.querySelector("#step-fetch-peer-btn");
    fetchButton.disabled = false;
    fetchButton.addEventListener("click", async () => {
      fetchButton.disabled = true;
      const sub = document.querySelector("#step-fetch-sub");
      const previous = sub.textContent;
      sub.textContent = "Waiting for permission and studio checks…";
      try {
        const result = await this.fetchLiveStudioCutsViaCustoms();
        if (!result.ok) sub.textContent = result.declined ? previous : "Couldn’t reach the studio · Try again";
      } finally {
        fetchButton.disabled = false;
      }
    });

    const heroPull = document.querySelector("#hero-pull-btn");
    heroPull.disabled = false;
    const toggleSentence = async event => {
      const pulled = this.withdrawals.get("cue-3");
      const already = pulled?.has("radio_documentary") && pulled.has("promo_teaser");
      await this.setSentenceWithdrawal({
        cueId: "cue-3",
        withdrawn: !already,
        purposes: ["radio_documentary", "promo_teaser"],
      });
      if (!already && event.target.closest("#step-withdraw-cue3-btn")) {
        const panel = document.querySelector("#repair-studio-panel");
        panel.focus({ preventScroll: true });
        panel.scrollIntoView();
      }
    };
    heroPull.addEventListener("click", toggleSentence);
    document.querySelector("#step-withdraw-cue3-btn").addEventListener("click", toggleSentence);

    document.querySelector("#step-handoff-btn")?.addEventListener("click", async () => {
      if (document.querySelector("#handoff-section").classList.contains("locked")) {
        document.querySelector("#handoff-section").scrollIntoView();
        return;
      }
      await this.reviewDelivery();
    });

    document.querySelector("#reset-vault-btn")?.addEventListener("click", async () => {
      if (this.localEditor.active) await this.localEditor.reset();
      else await this.resetEdits();
    });

    document.querySelector("#seal-package-btn")?.addEventListener("click", async () => {
      const result = await this.prepareReleasePackage({
        expectedVersion: this.version,
        releaseScope: "all_compliant_cuts",
      });
      document.querySelector("#handoff-summary-line").textContent = result.ok
        ? "Edits sealed. Choose “Send to studio” to review the delivery." : result.reason;
    });

    document.querySelector("#open-studio-handoff-btn")?.addEventListener("click", () => {
      void this.reviewDelivery();
    });

    document.querySelector("#reconcile-studio-btn")?.addEventListener("click", () => {
      void this.reconcileUnknownIntent();
    });

    document.querySelector("#run-benchmark-btn")?.addEventListener("click", () => {
      void this.renderBenchmarkSuite();
    });

    this.localEditor = new LocalEditor(this);
  }
}

export class VaultApp {
  static page = new VaultPage();
}

if (typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => { void VaultApp.page.initDom(); }, { once: true });
  } else {
    void VaultApp.page.initDom();
  }
}
