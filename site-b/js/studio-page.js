// SPDX-License-Identifier: Apache-2.0
// Authoritative page controller for Site B (Harborlight Community Radio Studio).
// Shared identically between the page UI controls and site-actions.js.
// Reads committed narrator editions directly from Origin B's first-party IndexedDB ledger.

import { STUDIO_CONFIG } from "./config.js";
import { auditEditions, playableWav } from "./edition-audit.js";
import { getCutPlanSnapshot, getReleaseTermsSnapshot, STUDIO_CATALOG } from "./studio-data.js";
import { createOwnerLedger } from "../witness/owner-adapter.mjs";

export class StudioPage {
  constructor() {
    this.stateVersion = 0;
    this.selectedCutId = "radio_bulletin";
    this.complianceRecords = [];
    this.ledger = createOwnerLedger("harborlight-studio-v4");
    this.acceptedSnapshot = { mutationCount: 0, versions: {}, records: [], keyThumbprint: "" };
    this.audioUrls = [];
  }

  initDom() {
    if (typeof document === "undefined") return;
    const originPill = document.querySelector("#studio-origin-pill");
    if (originPill) {
      originPill.title = window.location.origin;
    }
    const narratorLink = document.querySelector("#switch-to-narrator");
    if (narratorLink) {
      narratorLink.href = STUDIO_CONFIG.callerPageUrl;
    }

    const selectEl = document.querySelector("#selected-cut-select");
    if (selectEl) selectEl.value = this.selectedCutId;
    const draftBtn = document.querySelector("#select-draft-btn");
    const form = document.querySelector("#compliance-form");
    const refreshBtn = document.querySelector("#refresh-ledger-btn");

    draftBtn?.addEventListener("click", () => {
      const cutId = selectEl ? selectEl.value : "radio_bulletin";
      const res = this.selectDraft(cutId);
      this.setFeedback(res.ok ? res.message : res.reason, res.ok ? "ok" : "err");
    });

    form?.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const noteEl = document.querySelector("#producer-note-input");
      const note = noteEl ? noteEl.value.trim() : "";
      const res = this.recordCompliance({
        editionId: STUDIO_CATALOG.editionId,
        producerNote: note,
        expectedVersion: this.stateVersion,
      });
      this.setFeedback(res.ok ? res.message : res.reason, res.ok ? "ok" : "err");
      if (res.ok && noteEl) noteEl.value = "";
    });

    refreshBtn?.addEventListener("click", () => {
      void this.refreshAcceptedLedger();
    });

    const revision = document.querySelector("#studio-rev-pill");
    if (revision) revision.textContent = `Revision ${STUDIO_CATALOG.revision}`;
    this.renderEdls();
    this.renderStateVersion();
    void this.refreshAcceptedLedger();
  }

  getCutPlan(edition = "all") {
    const snap = getCutPlanSnapshot(edition);
    if (!snap.ok) return snap;
    return {
      ...snap,
      selectedCutId: this.selectedCutId,
      version: this.stateVersion,
      stateVersion: this.stateVersion,
      complianceRecordCount: this.complianceRecords.length,
      latestCompliance: this.complianceRecords[this.complianceRecords.length - 1] || null,
      ownerMutationCount: this.acceptedSnapshot.mutationCount,
      narratorVaultLink: STUDIO_CONFIG.callerPageUrl,
    };
  }

  getReleaseTerms() {
    return {
      ...getReleaseTermsSnapshot(),
      version: this.stateVersion,
      stateVersion: this.stateVersion,
      acceptedEditionsCount: this.acceptedSnapshot.records.length,
      ownerMutationCount: this.acceptedSnapshot.mutationCount,
      ownerKeyThumbprint: this.acceptedSnapshot.keyThumbprint || null,
      narratorVaultLink: STUDIO_CONFIG.callerPageUrl,
    };
  }

  selectDraft(cutId) {
    const cut = STUDIO_CATALOG.cuts.find((c) => c.cutId === cutId);
    if (!cut) {
      return {
        ok: false,
        field: "cutId",
        reason: `Unknown cut "${cutId}". Choose radio_bulletin.`,
      };
    }
    this.selectedCutId = cut.cutId;
    this.stateVersion += 1;
    const origSamples = cut.clips.reduce((acc, c) => acc + (c.endSample - c.startSample), 0);
    const origSec = origSamples / cut.sampleRate;
    if (typeof document !== "undefined") {
      const sel = document.querySelector("#selected-cut-select");
      if (sel) sel.value = cut.cutId;
      this.renderEdls();
      this.renderStateVersion();
    }
    return {
      ok: true,
      selectedCutId: cut.cutId,
      title: cut.title,
      purpose: cut.purpose,
      originalDurationSec: origSec,
      minDurationSec: cut.minDurationSec,
      maxDurationSec: cut.maxDurationSec,
      slotCompliantBeforeWithdrawal: origSec >= cut.minDurationSec && origSec <= cut.maxDurationSec,
      stateVersion: this.stateVersion,
      message: `${cut.title} runs for ${origSec.toFixed(2)} s in a ${cut.minDurationSec}–${cut.maxDurationSec} s slot. ${cut.producerNote}`,
    };
  }

  checkCompliance(args = {}) {
    if (!args || typeof args !== "object") {
      return { ok: false, reason: "Missing compliance sign-off arguments." };
    }
    if (args.editionId !== STUDIO_CATALOG.editionId) {
      return {
        ok: false,
        field: "editionId",
        reason: `Unknown edition "${args.editionId}". Expected "${STUDIO_CATALOG.editionId}".`,
      };
    }
    const note = typeof args.producerNote === "string" ? args.producerNote.trim() : "";
    if (note.length < 3 || note.length > 240) {
      return {
        ok: false,
        field: "producerNote",
        reason: "Enter a producer’s note of 3 to 240 characters.",
      };
    }
    if (!Number.isInteger(args.expectedVersion) || args.expectedVersion !== this.stateVersion) {
      return {
        ok: false,
        field: "expectedVersion",
        reason: `Stale state version ${args.expectedVersion}; current studio state version is ${this.stateVersion}. Read website_get_cut_plan again before recording sign-off.`,
      };
    }
    return {
      ok: true,
      editionId: args.editionId,
      producerNote: note,
      revision: STUDIO_CATALOG.revision,
      termsVersion: STUDIO_CATALOG.termsVersion,
      expectedVersion: this.stateVersion,
    };
  }

  recordCompliance(args) {
    const check = this.checkCompliance(args);
    if (!check.ok) return check;
    this.stateVersion += 1;
    const record = {
      signOffId: `HL-SIGNOFF-${String(this.complianceRecords.length + 1).padStart(3, "0")}`,
      editionId: check.editionId,
      revision: check.revision,
      termsVersion: check.termsVersion,
      producerNote: check.producerNote,
      recordedAt: new Date().toISOString(),
      stateVersion: this.stateVersion,
    };
    this.complianceRecords.push(record);
    if (typeof document !== "undefined") {
      this.renderStateVersion();
      this.setFeedback(
        `Sign-off recorded for revision ${record.revision}. “${record.producerNote}”`,
        "ok",
      );
    }
    return {
      ok: true,
      ...record,
      message: `Sign-off recorded for revision ${record.revision}. “${record.producerNote}”`,
    };
  }

  async refreshAcceptedLedger() {
    try {
      const stats = await this.ledger.getStats();
      this.acceptedSnapshot = stats;
      if (typeof document !== "undefined") {
        await this.renderAcceptedLedger(stats);
      }
      return stats;
    } catch (error) {
      console.error("Failed to refresh studio ledger", error);
      if (typeof document !== "undefined") {
        const message = document.createElement("p");
        message.className = "status-banner err";
        message.textContent = "Could not read this browser’s ledger. Check site storage and refresh.";
        document.querySelector("#accepted-editions-list")?.replaceChildren(message);
      }
      return this.acceptedSnapshot;
    }
  }

  renderStateVersion() {
    const el = document.querySelector("#studio-state-version");
    if (el) el.textContent = `Version ${this.stateVersion}`;
  }

  setFeedback(text, kind = "") {
    const el = document.querySelector("#compliance-feedback");
    if (!el) return;
    el.textContent = text;
    el.className = `status-banner${kind ? ` ${kind}` : ""}`;
  }

  renderEdls() {
    const list = document.querySelector("#edl-list");
    if (!list) return;
    list.replaceChildren();

    for (const cut of STUDIO_CATALOG.cuts) {
      const card = document.createElement("div");
      card.className = `cut-card${cut.cutId === this.selectedCutId ? " selected" : ""}`;

      const head = document.createElement("div");
      head.className = "cut-head";
      const h3 = document.createElement("h3");
      h3.textContent = cut.title;
      const tag = document.createElement("span");
      tag.className = "pill pill-amber";
      tag.textContent = `${cut.minDurationSec}–${cut.maxDurationSec} s slot`;
      head.append(h3, tag);

      const meta = document.createElement("div");
      meta.className = "cut-meta";
      const totalSamples = cut.clips.reduce((s, c) => s + (c.endSample - c.startSample), 0);
      const durSec = (totalSamples / cut.sampleRate).toFixed(2);
      meta.textContent = `${cut.broadcastSlot} · ${durSec} s`;

      const table = document.createElement("table");
      table.className = "clip-table";
      const thead = document.createElement("thead");
      const thr = document.createElement("tr");
      for (const label of ["Clip", "From tape", "Length"]) {
        const th = document.createElement("th");
        th.textContent = label;
        thr.append(th);
      }
      thead.append(thr);
      const tbody = document.createElement("tbody");
      for (const clip of cut.clips) {
        const tr = document.createElement("tr");
        const td1 = document.createElement("td");
        td1.textContent = clip.label;
        const td2 = document.createElement("td");
        td2.className = "mono";
        td2.textContent = `${(clip.startSample / cut.sampleRate).toFixed(2)}s – ${(clip.endSample / cut.sampleRate).toFixed(2)}s`;
        const td3 = document.createElement("td");
        td3.className = "mono";
        td3.textContent = `${((clip.endSample - clip.startSample) / cut.sampleRate).toFixed(2)} s`;
        td2.title = `Samples ${clip.startSample.toLocaleString()} to ${clip.endSample.toLocaleString()} (exclusive)`;
        tr.append(td1, td2, td3);
        tbody.append(tr);
      }
      table.append(thead, tbody);

      card.append(head, meta, table);
      if (cut.producerNote) {
        const note = document.createElement("p");
        note.className = "cut-note";
        note.textContent = cut.producerNote;
        card.append(note);
      }
      list.append(card);
    }
  }

  async renderAcceptedLedger(stats) {
    for (const url of this.audioUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    this.audioUrls = [];

    const mutEl = document.querySelector("#metric-mutations");
    const edEl = document.querySelector("#metric-editions");
    const dupEl = document.querySelector("#metric-duplicates");
    if (mutEl) mutEl.textContent = String(stats.mutationCount);
    if (edEl) edEl.textContent = String(stats.records.length);
    const audit = auditEditions(stats);
    if (dupEl) dupEl.textContent = String(audit.duplicates);

    const container = document.querySelector("#accepted-editions-list");
    if (!container) return;
    container.replaceChildren();
    if (audit.countMismatch || audit.duplicates) {
      const warning = document.createElement("p");
      warning.setAttribute("role", "alert");
      warning.className = "status-banner err";
      warning.textContent = [
        audit.countMismatch && "The save count differs from the number of ledger entries.",
        audit.duplicates && "Duplicate deliveries found. Check the ledger before broadcast.",
      ].filter(Boolean).join(" ");
      container.append(warning);
    }

    if (!stats.records.length) {
      const p = document.createElement("p");
      p.className = "status-banner";
      p.textContent = "No editions saved yet. Send a cleared edit from the Contributor Vault, approve it here, then refresh the ledger to listen.";
      container.append(p);
      return;
    }

    for (const rec of [...stats.records].reverse()) {
      const box = document.createElement("div");
      box.className = "accepted-item";

      const top = document.createElement("div");
      top.className = "cut-head";
      const title = document.createElement("strong");
      title.textContent = `School vote · Edition ${rec.resultVersion}`;
      const badge = document.createElement("span");
      badge.className = "pill pill-emerald";
      badge.textContent = "Signed receipt";
      const flagMissing = () => {
        badge.className = "pill pill-vermilion";
        badge.setAttribute("role", "alert");
        badge.textContent = "⚠ Missing or unplayable audio · Do not broadcast";
      };
      if (audit.missingAudio.has(rec)) flagMissing();
      top.append(title, badge);

      const meta = document.createElement("p");
      meta.className = "cut-meta";
      const cutCount = Array.isArray(rec.payload?.cuts) ? rec.payload.cuts.length : 0;
      meta.textContent = `${cutCount} cleared ${cutCount === 1 ? "edit" : "edits"} · Revision ${rec.payload?.studioRevision ?? "unknown"}`;
      box.append(top, meta);

      const media = rec.attachment;
      if (media && Array.isArray(media.cuts)) {
        for (const cut of media.cuts) {
          if (!cut) continue;
          const cutRow = document.createElement("div");
          cutRow.className = "accepted-cut";

          const cutLabel = document.createElement("h3");
          cutLabel.textContent = `${cut.title} · ${cut.outputDurationSec} s`;
          cutRow.append(cutLabel);

          if (playableWav(cut.wavBytes)) {
            const blob = new Blob([cut.wavBytes], { type: "audio/wav" });
            const url = URL.createObjectURL(blob);
            this.audioUrls.push(url);
            const audio = document.createElement("audio");
            audio.addEventListener("error", flagMissing, { once: true });
            audio.controls = true;
            audio.setAttribute("aria-label", cut.title);
            audio.src = url;
            cutRow.append(audio);
          }

          if (cut.vttText) {
            const pre = document.createElement("pre");
            pre.className = "vtt-pre";
            pre.textContent = cut.vttText;
            const details = document.createElement("details");
            const label = document.createElement("summary");
            label.textContent = "View timed captions";
            details.append(label, pre);
            cutRow.append(details);
          }
          box.append(cutRow);
        }
      }
      container.append(box);
    }
  }
}

export class StudioApp {
  static page = new StudioPage();
}

if (typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => StudioApp.page.initDom(), { once: true });
  } else {
    StudioApp.page.initDom();
  }
}
