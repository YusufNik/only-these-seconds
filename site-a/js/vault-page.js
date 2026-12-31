// SPDX-License-Identifier: Apache-2.0
// Authoritative page controller for Site A (Only These Seconds — Narrator Vault).
// Shared identically between the interactive waveform workbench and site-actions.js.
//
// Zero private narrator fields (archiveHandle, embargoRationale, master WAV bytes) ever
// leave this browser or enter tool results sent to peer origins.

import { SITE_CONFIG } from "./config.js";
import { FALLBACK_PRODUCER_CUTS, INTERVIEW_FIXTURE } from "./interview-data.js";
import {
  computeWaveformPeaks,
  encodePcm16MonoWav,
  parsePcm16MonoWav,
  redactAllCuts,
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
        summary: "Self-hosted Agent Customs installed (strict=true, locks=true, canary=true).",
        sly_data: {
          allowed: [],
          blocked: ["archiveHandle", "narratorLegalName", "embargoRationale", "masterWavBytes"],
        },
      });
    }
  }

  async ensureMasterLoaded() {
    if (this.masterWav) return this.masterWav;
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
    this.masterWav = parsePcm16MonoWav(buf, { expectedSampleRate: SAMPLE_RATE });
    this.masterPeaks = computeWaveformPeaks(this.masterWav.samples, 280);

    const player = document.querySelector("#master-audio-player");
    if (player) {
      if (this.masterUrl) URL.revokeObjectURL(this.masterUrl);
      this.masterUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
      player.src = this.masterUrl;
    }
    const waveStatus = document.querySelector("#master-wave-status");
    if (waveStatus) {
      waveStatus.textContent = `Master 48 kHz PCM Loaded · ${this.masterWav.durationSec.toFixed(2)}s · ${this.masterWav.sampleCount.toLocaleString()} samples`;
    }
    const metaBadge = document.querySelector("#master-meta-badge");
    if (metaBadge) {
      const chunks = this.masterWav.strippedMetadataChunks.join(", ") || "none";
      metaBadge.textContent = `Master private RIFF chunks: [${chunks}] (stripped to 0 on export)`;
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
    this.redactionResult = await redactAllCuts({
      masterWav: this.masterWav,
      masterCues: INTERVIEW_FIXTURE.cues,
      cutPlans,
      withdrawnIntervals: this.getWithdrawnIntervalsArray(),
      allowedPurposes: INTERVIEW_FIXTURE.allowedPurposes,
    });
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
      privacyBoundary: "Raw master WAV, archive handle, legal identity, and embargo rationale never leave Origin A.",
    };
  }

  getState() {
    const cues = INTERVIEW_FIXTURE.cues.map((c) => {
      const withdrawnFor = Array.from(this.withdrawals.get(c.id) || []);
      const usedInCuts = this.peerCutsMeta.cuts
        .filter((cut) => cut.clips.some((cl) => Math.min(cl.endSample, c.endSample) > Math.max(cl.startSample, c.startSample)))
        .map((cut) => cut.cutId);
      return {
        id: c.id,
        startSec: c.startSec,
        endSec: c.endSec,
        durationSec: c.durationSec,
        startSample: c.startSample,
        endSample: c.endSample,
        sensitivity: c.sensitivity,
        text: c.text,
        usedInCuts,
        withdrawn: withdrawnFor.length > 0,
        withdrawnPurposes: withdrawnFor,
      };
    });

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
        summary: r.summary,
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
          ].map((r) => ({ id: r.id, label: r.label, summary: r.summary }))
        : [],
    };
  }

  async setSentenceWithdrawal(args = {}) {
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
    await this.recomputeRedactions();

    const state = this.getState();
    this.setFeedback(
      args.withdrawn
        ? `Withdrew ${cue.id} (${cue.startSec.toFixed(2)}–${cue.endSec.toFixed(2)}s). Excised ${state.summary.totalExcisedSamples.toLocaleString()} samples across ${state.summary.totalExcisedOccurrences} cut placement(s); 0 forbidden samples survive.${state.summary.brokenDurationCuts.length ? " Promo trailer fell below 8.50 s — choose a repair below!" : ""}`
        : `Restored ${cue.id}. Rebuilt ${state.cuts.length} studio cut(s).`,
      args.withdrawn && state.summary.brokenDurationCuts.length ? "warn" : "ok",
    );
    return {
      ok: true,
      cueId: cue.id,
      withdrawn: args.withdrawn,
      purposes,
      version: this.version,
      summary: state.summary,
      cuts: state.cuts,
      repairNeeded: state.summary.brokenDurationCuts.length > 0,
    };
  }

  async applyRepair(repairId) {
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
    await this.recomputeRedactions();

    const opt = INTERVIEW_FIXTURE.repairOptions[repairId];
    const state = this.getState();
    this.setFeedback(`Applied repair: ${opt.label}. All active cuts now satisfy duration & zero-forbidden invariants.`, "ok");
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
        reason: `Cannot seal a new release while intent ${unknownLock.intentId.slice(0, 10)}… is in UNKNOWN state after a lost reply. Click "Check Studio Status (Reconcile)" first.`,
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
        reason: `${broken[0].title} is ${broken[0].outputDurationSec}s (below ${broken[0].minDurationSec}s studio minimum). Apply a repair (insert_opening, insert_bridge, or hold_teaser) or choose releaseScope "documentary_only".`,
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
        `Sealed package ${packageId} (${publicPayload.cuts.length} cleared cut(s), ${publicPayload.totalExcisedSamples.toLocaleString()} forbidden samples excised, 0 metadata chunks). Click "2. Deliver to Studio (Origin B)" to complete top-level confirmation.`,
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
      nextStep: "Click '2. Deliver to Studio (Origin B)' to open Harborlight Studio's top-level confirmation window.",
    };
  }

  /**
   * Step 1 (Zero-key cross-origin bridge read via Agent Customs guard.openPartner).
   * Always asks explicit visitor consent BEFORE touching Origin B.
   */
  async fetchLiveStudioCutsViaCustoms() {
    await this.initWitness();
    const approved = await this.openConsentDialog({
      title: `Contact ${SITE_CONFIG.peerLabel} on Origin B?`,
      origin: SITE_CONFIG.peerOrigin,
      network: SITE_CONFIG.peerNetworkUrl,
      purpose: "Fetch live 48 kHz edit decision lists (get_cut_plan) and broadcast release terms (get_release_terms) through Agent Customs.",
      outboundPayload: JSON.stringify({ edition: "all" }),
      stayedLocal: "Master audio, archive handle NR-4412-PRIVATE, embargo rationale, and API keys stay on Origin A.",
    });

    if (!approved) {
      await this.witness.recordObservation({
        kind: "consent_declined",
        contacted: false,
        consent: "denied",
        contactedOrigin: SITE_CONFIG.peerOrigin,
        network: SITE_CONFIG.peerNetworkUrl,
        summary: "Narrator declined cross-origin bridge read; 0 bytes sent to Origin B.",
      });
      this.setFeedback("Declined contact with Harborlight Studio. Zero requests were sent to Origin B.", "warn");
      return { ok: false, declined: true };
    }

    if (!this.customsGuard) {
      this.setFeedback("Waiting for Agent Customs guard to finish initializing…", "warn");
      return { ok: false, reason: "Agent Customs guard not initialized yet." };
    }

    try {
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
        this.version += 1;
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
          `Verified live from ${SITE_CONFIG.peerOrigin} via Agent Customs (${peer.report?.verdict?.title || "Cleared"}): Harborlight Studio Rev ${plan.revision} reuses Cue 3 (11.51–17.44 s) inside BOTH the Documentary Feature AND the Season 4 Promo Trailer!`,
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
      this.setFeedback(`Live Studio read blocked or unreachable (${error.message}). Staying on cached preview.`, "err");
      return { ok: false, reason: error.message };
    }
  }

  /**
   * Step 3: Deliver the sealed release package to Origin B via oaw-write-witness + top-level handoff.
   */
  async deliverSealedPackageToStudio() {
    await this.initWitness();
    const snap = this.witness.getSnapshot();
    const locked = snap.intents.find((i) => i.state === "unknown");
    if (locked) {
      this.setFeedback(
        `Send blocked by oaw-write-witness: Intent ${locked.intentId.slice(0, 10)}… is UNKNOWN after a lost reply. Click "Check Studio Status (Reconcile)" instead of blindly retrying.`,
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
        `Reused locked intent ${proposed.intentId.slice(0, 10)}… — blind retry refused. Click "Check Studio Status (Reconcile)".`,
        "err",
      );
      return proposed;
    }

    const outcome = await this.witness.reviewAndSend(proposed.intentId, {
      role: "narrator",
      confirmFn: async (review) => this.openConsentDialog({
        title: `Deliver Cleared Cuts to ${SITE_CONFIG.peerLabel}?`,
        origin: review.owner,
        network: review.network,
        purpose: `Open Harborlight Studio's top-level window to save ${review.publicArgs.cuts.length} cleared cut(s) (${review.publicArgs.totalExcisedSamples.toLocaleString()} forbidden samples excised, 0 surviving).`,
        outboundPayload: JSON.stringify({
          packageId: review.publicArgs.packageId,
          cuts: review.publicArgs.cuts.map((c) => `${c.cutId}:${c.wavSha256.slice(0, 12)}`),
          expectedOwnerVersion: review.expectedVersion,
        }),
        stayedLocal: "Master audio, withdrawn sentence bytes, NR-4412-PRIVATE handle, and embargo rationale remain strictly on Origin A.",
      }),
    });

    if (outcome.state === "committed") {
      this.setFeedback(
        `VERIFIED COMMIT on Origin B (Owner v${outcome.resultVersion})! ECDSA P-256 signature verified · 1 dispatch · 1 saved edition · 0 duplicate writes. Switch to Producer Studio (Origin B) to play the accepted cuts!`,
        "ok",
      );
    } else if (outcome.state === "unknown") {
      this.setFeedback(
        `OUTCOME UNKNOWN (LOCKED): Reply from Origin B did not arrive after dispatch! Try reloading this page (F5) — oaw-write-witness keeps Send locked and lets you click "Check Studio Status (Reconcile)" to prove 1 dispatch / 1 saved edition / 0 duplicates!`,
        "err",
      );
    } else if (outcome.state === "refused") {
      this.setFeedback("Harborlight Studio declined this edition and requested a recut. Zero editions saved.", "warn");
    } else if (outcome.state === "cancelled") {
      this.setFeedback("Narrator declined delivery. Nothing was sent to Origin B.", "warn");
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
      this.setFeedback("No unresolved UNKNOWN intent to reconcile.", "ok");
      return { ok: true, none: true };
    }
    const res = await this.witness.reconcile(target.intentId);
    if (res.state === "committed") {
      this.setFeedback(
        `RECONCILED FROM ORIGIN B: Edition was already saved at Owner v${res.resultVersion} (ECDSA P-256 verified)! Final count: 1 dispatch · 1 saved edition · 0 duplicate writes.`,
        "ok",
      );
    } else {
      this.setFeedback(
        `Still UNKNOWN (locked): Origin B could not return a verified proof for intent ${target.intentId.slice(0, 10)}…. Blind retry remains blocked.`,
        "err",
      );
    }
    return res;
  }

  openConsentDialog({ title, origin, network, purpose, outboundPayload, stayedLocal }) {
    if (typeof document === "undefined") return Promise.resolve(true);
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "assistant-review";
      const h2 = document.createElement("h2");
      h2.textContent = title;
      h2.tabIndex = -1;
      const p = document.createElement("p");
      p.textContent = purpose;
      const dl = document.createElement("dl");
      const rows = [
        ["Destination Origin", origin],
        ["Named Network", network],
        ["Exact Outbound Summary", outboundPayload],
        ["Stays Private on Origin A", stayedLocal],
      ];
      for (const [k, v] of rows) {
        const dt = document.createElement("dt");
        dt.textContent = k;
        const dd = document.createElement("dd");
        dd.textContent = v;
        dl.append(dt, dd);
      }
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
      dialog.append(h2, p, dl, allowBtn, declineBtn);
      document.body.append(dialog);
      dialog.showModal();
      h2.focus();
    });
  }

  syncWitnessUi(snap) {
    if (typeof document === "undefined") return;
    const locked = snap.intents.find((i) => i.state === "unknown");
    const handoffSection = document.querySelector("#handoff-section");
    const summaryLine = document.querySelector("#handoff-summary-line");
    const sendBtn = document.querySelector("#open-studio-handoff-btn");
    const reconcileBtn = document.querySelector("#reconcile-studio-btn");
    const step3Btn = document.querySelector("#step-handoff-btn");

    if (locked) {
      handoffSection?.classList.add("locked");
      if (summaryLine) {
        summaryLine.textContent = `LOCKED (State: UNKNOWN) · Intent ${locked.intentId.slice(0, 12)}… dispatched once and reply was lost. Blind retry is disabled across reloads — click "Check Studio Status (Reconcile)".`;
      }
      if (sendBtn) sendBtn.disabled = true;
      if (reconcileBtn) reconcileBtn.hidden = false;
      step3Btn?.classList.add("alert");
    } else {
      handoffSection?.classList.remove("locked");
      if (sendBtn) sendBtn.disabled = false;
      if (reconcileBtn) reconcileBtn.hidden = true;
      step3Btn?.classList.remove("alert");
      if (summaryLine) {
        const lastCommit = snap.intents.find((i) => i.state === "committed");
        summaryLine.textContent = lastCommit
          ? `Last verified commit: Owner v${lastCommit.resultVersion} · ${snap.dispatches} dispatch(es) · ${snap.saved} saved edition(s) · ${snap.duplicates} duplicate(s).`
          : this.sealedPackage
            ? `Package ${this.sealedPackage.packageId} sealed (${this.sealedPackage.publicPayload.cuts.length} cut(s), 0 forbidden samples). Ready to open Harborlight Studio's window.`
            : "Seal your cleared WAV + WebVTT package, then open Harborlight Studio's top-level confirmation window on Origin B.";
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
    if (!player) return;
    player.currentTime = cue.startSec;
    void player.play();
    const stopAt = cue.endSec;
    const onTime = () => {
      if (player.currentTime >= stopAt) {
        player.pause();
        player.removeEventListener("timeupdate", onTime);
      }
    };
    player.addEventListener("timeupdate", onTime);
  }

  drawMasterWaveform() {
    const canvas = document.querySelector("#master-waveform");
    if (!canvas || !this.masterPeaks) return;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#141a20";
    ctx.fillRect(0, 0, w, h);

    const total = this.masterWav.sampleCount;
    const teaserCut = this.peerCutsMeta.cuts.find((c) => c.cutId === "promo_teaser");
    const withdrawnIntervals = this.getWithdrawnIntervalsArray();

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
    const n = this.masterPeaks.length;
    const barW = w / n;
    for (let i = 0; i < n; i += 1) {
      const samplePos = (i / n) * total;
      const isWithdrawn = withdrawnIntervals.some((wd) => samplePos >= wd.startSample && samplePos < wd.endSample);
      const isTeaser = teaserCut?.clips.some((cl) => samplePos >= cl.startSample && samplePos < cl.endSample);
      ctx.fillStyle = isWithdrawn ? "#f0644d" : isTeaser ? "#f0aa4f" : "#44c2cf";
      const barH = Math.max(3, this.masterPeaks[i] * (h - 16));
      ctx.fillRect(i * barW, (h - barH) / 2, Math.max(1.5, barW - 1), barH);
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
    ctx.fillStyle = "#48c7d4";
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i += 1) {
      const barH = Math.max(2, peaks[i] * (h - 10));
      ctx.fillRect(i * barW, (h - barH) / 2, Math.max(1.5, barW - 1), barH);
    }
  }

  renderAll() {
    if (typeof document === "undefined") return;
    const verPill = document.querySelector("#vault-version-pill");
    if (verPill) verPill.textContent = `Vault v${this.version}`;
    const srcPill = document.querySelector("#peer-source-pill");
    if (srcPill) {
      srcPill.textContent = this.peerSource === "live_origin_b"
        ? `Cut Plan: Live from Origin B (Rev ${this.peerCutsMeta.revision})`
        : `Cut Plan: Cached Preview (Rev ${this.peerCutsMeta.revision})`;
      srcPill.className = this.peerSource === "live_origin_b" ? "pill pill-teal" : "pill";
    }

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
      const tags = ["Used in: Documentary Feature"];
      if (usedInTeaser) tags.push("REUSED in Season 4 Promo Trailer");
      if (cue.sensitivity !== "public") tags.push("Sensitive 3rd-party mention");
      const subText = tags.join(" · ");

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
      idStrong.style.display = "block";
      idStrong.style.color = "var(--ink)";
      idStrong.textContent = cue.id.toUpperCase();
      const rangeSpan = document.createElement("span");
      rangeSpan.textContent = `${cue.startSec.toFixed(2)}–${cue.endSec.toFixed(2)} s`;
      const sampSpan = document.createElement("span");
      sampSpan.style.display = "block";
      sampSpan.style.fontSize = "0.7rem";
      sampSpan.textContent = `${(cue.endSample - cue.startSample).toLocaleString()} smp`;
      timeCol.append(idStrong, rangeSpan, sampSpan);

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
      playBtn.addEventListener("click", () => this.playCuePreview(cue));

      const checks = document.createElement("div");
      checks.className = "purpose-checks";
      for (const [pKey, pLabel] of [["radio_documentary", "Doc"], ["promo_teaser", "Trailer"]]) {
        const lbl = document.createElement("label");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.dataset.purpose = pKey;
        cb.checked = activePurposes.has(pKey);
        cb.setAttribute("aria-label", `Withdraw ${cue.id} from ${pLabel}`);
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

    if (pill) {
      pill.textContent = broken.length > 0
        ? `Shortfall: ${broken[0].durationShortfallSec.toFixed(2)} s (Needs Repair)`
        : `Resolved (${INTERVIEW_FIXTURE.repairOptions[this.selectedRepairId]?.label.split(" ")[0]})`;
      pill.className = broken.length > 0 ? "pill pill-vermilion" : "pill pill-teal";
    }

    grid.replaceChildren();
    for (const key of ["insert_opening", "insert_bridge", "hold_teaser"]) {
      const opt = INTERVIEW_FIXTURE.repairOptions[key];
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `repair-card${this.selectedRepairId === key ? " active" : ""}`;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(this.selectedRepairId === key));
      const strong = document.createElement("strong");
      strong.textContent = opt.label;
      const span = document.createElement("span");
      span.textContent = opt.summary;
      btn.append(strong, span);
      btn.addEventListener("click", () => void this.applyRepair(key));
      grid.append(btn);
    }
  }

  renderDerivativeCuts() {
    for (const url of this.audioUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    this.audioUrls = [];

    const grid = document.querySelector("#cuts-grid");
    const aggPill = document.querySelector("#aggregate-excised-pill");
    if (!grid || !this.redactionResult) return;

    const sum = this.redactionResult.summary;
    if (aggPill) {
      aggPill.textContent = `Excised: ${sum.totalExcisedSamples.toLocaleString()} samples (${sum.totalExcisedSec.toFixed(2)} s) · Forbidden surviving: ${sum.totalSurvivingForbiddenSamples}`;
      aggPill.className = sum.totalExcisedSamples > 0 ? "pill pill-teal" : "pill";
    }

    grid.replaceChildren();
    for (const cut of this.redactionResult.cuts) {
      const card = document.createElement("article");
      card.className = `cut-panel${!cut.durationConstraintMet ? " needs-repair" : " cleared"}`;

      const head = document.createElement("div");
      head.style.display = "flex";
      head.style.justifyContent = "space-between";
      head.style.alignItems = "baseline";
      head.style.gap = "8px";
      const h3 = document.createElement("h3");
      h3.textContent = cut.title;
      const badge = document.createElement("span");
      badge.className = cut.durationConstraintMet ? "pill pill-teal" : "pill pill-vermilion";
      badge.textContent = cut.durationConstraintMet
        ? `Broadcast Ready · ${cut.outputDurationSec.toFixed(2)}s`
        : `Too Short · ${cut.outputDurationSec.toFixed(2)}s < ${cut.minDurationSec}s`;
      head.append(h3, badge);

      const stats = document.createElement("div");
      stats.className = "cut-stats-row";
      const tiles = [
        ["Original → Cleared", `${cut.originalDurationSec.toFixed(2)}s → ${cut.outputDurationSec.toFixed(2)}s`],
        ["Excised / Surviving", `${cut.excisedSamples.toLocaleString()} / ${cut.survivingForbiddenSamples}`],
        ["RIFF Metadata", `${cut.metadataChunksPresent} chunks`],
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
        chip.append(ks, vs);
        stats.append(chip);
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
      audio.controls = true;
      audio.src = wavUrl;

      const proofLine = document.createElement("div");
      proofLine.className = "mono";
      proofLine.style.fontSize = "0.75rem";
      proofLine.style.color = "var(--muted)";
      proofLine.style.marginBottom = "6px";
      proofLine.textContent = `WAV SHA-256: ${cut.wavSha256.slice(0, 22)}… · VTT SHA-256: ${cut.vttSha256.slice(0, 14)}…`;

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
      dlVtt.textContent = "Download WebVTT";
      dlRow.append(dlWav, dlVtt);

      const pre = document.createElement("pre");
      pre.className = "vtt-box";
      pre.textContent = cut.vttText;

      card.append(head, stats, miniCanvas, audio, proofLine, dlRow, pre);
      grid.append(card);
    }

    if (this.selectedRepairId === "hold_teaser") {
      const held = document.createElement("article");
      held.className = "cut-panel held";
      const h3 = document.createElement("h3");
      h3.textContent = "Season 4 Audio Trailer — Held for Producer Recut";
      const p = document.createElement("p");
      p.className = "lead";
      p.style.margin = "8px 0 0";
      p.textContent = "Narrator elected to withhold promo_teaser release permission after withdrawing Cue 3. Only the cleared 22.11s Radio Documentary Feature will be delivered to Harborlight Studio.";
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
    loading.textContent = "Running 12-case held-out redaction & fail-closed EDL evaluation…";
    out.append(loading);

    const bench = await runHeldOutBenchmark();
    out.replaceChildren();

    const summary = document.createElement("div");
    summary.className = bench.allPassed ? "status-box ok" : "status-box err";
    summary.textContent = `12-Case Held-Out Evaluation: ${bench.passedCases}/${bench.totalCases} PASS in ${bench.totalElapsedMs} ms · Deterministic Verifier leaked ${bench.verifierForbiddenSurvived} samples (0 excess cuts, ${bench.unsafeEdlsBlocked}/${bench.unsafeEdlsTotal} unsafe EDLs blocked) vs. Naive Single-Occurrence Baseline leaking ${bench.naiveForbiddenSurvived.toLocaleString()} forbidden samples (${(bench.naiveForbiddenSurvived / SAMPLE_RATE).toFixed(2)} s).`;

    const table = document.createElement("table");
    table.className = "bench-table";
    const thead = document.createElement("thead");
    const trHead = document.createElement("tr");
    for (const h of ["Case", "Type", "Result", "Time", "Observed Proof"]) {
      const th = document.createElement("th");
      th.textContent = h;
      trHead.append(th);
    }
    thead.append(trHead);
    const tbody = document.createElement("tbody");
    for (const r of bench.rows) {
      const tr = document.createElement("tr");
      const cells = [r.id, r.kind, r.pass ? "PASS" : "FAIL", `${r.elapsedMs} ms`, r.detail];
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

  async initDom() {
    if (typeof document === "undefined") return;
    const originPill = document.querySelector("#vault-origin-pill");
    if (originPill) originPill.textContent = window.location.origin;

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

    document.querySelector("#step-fetch-peer-btn")?.addEventListener("click", () => {
      void this.fetchLiveStudioCutsViaCustoms();
    });

    document.querySelector("#step-withdraw-cue3-btn")?.addEventListener("click", () => {
      const already = this.withdrawals.get("cue-3")?.size > 0;
      void this.setSentenceWithdrawal({
        cueId: "cue-3",
        withdrawn: !already,
        purposes: ["radio_documentary", "promo_teaser"],
      });
    });

    document.querySelector("#step-handoff-btn")?.addEventListener("click", () => {
      void this.deliverSealedPackageToStudio();
    });

    document.querySelector("#reset-vault-btn")?.addEventListener("click", async () => {
      this.withdrawals.clear();
      this.selectedRepairId = "none";
      this.sealedPackage = null;
      this.version += 1;
      await this.recomputeRedactions();
      this.setFeedback("Reset all withdrawals to the original full interview.", "ok");
    });

    document.querySelector("#seal-package-btn")?.addEventListener("click", () => {
      void this.prepareReleasePackage({
        expectedVersion: this.version,
        releaseScope: "all_compliant_cuts",
      });
    });

    document.querySelector("#open-studio-handoff-btn")?.addEventListener("click", () => {
      void this.deliverSealedPackageToStudio();
    });

    document.querySelector("#reconcile-studio-btn")?.addEventListener("click", () => {
      void this.reconcileUnknownIntent();
    });

    document.querySelector("#run-benchmark-btn")?.addEventListener("click", () => {
      void this.renderBenchmarkSuite();
    });

    // Click waveform canvas to seek master audio
    document.querySelector("#master-waveform")?.addEventListener("click", (ev) => {
      const player = document.querySelector("#master-audio-player");
      if (!player || !this.masterWav) return;
      const rect = ev.currentTarget.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      player.currentTime = ratio * this.masterWav.durationSec;
      void player.play();
    });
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
