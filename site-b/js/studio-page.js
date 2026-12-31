// SPDX-License-Identifier: Apache-2.0
// Authoritative page controller for Site B (Harborlight Community Radio Studio).
// Shared identically between the page UI controls and site-actions.js.
// Reads committed narrator editions directly from Origin B's first-party IndexedDB ledger.

import { STUDIO_CONFIG } from "./config.js";
import { getCutPlanSnapshot, getReleaseTermsSnapshot, STUDIO_CATALOG } from "./studio-data.js";
import { createOwnerLedger, verifyOwnerSignature } from "../witness/owner-adapter.mjs";

const MEDIA_DB_NAME = "ots-studio-media/v1";

/**
 * Small browser-local IndexedDB blob store for accepted cleared WAV/VTT payloads so
 * Origin B's Studio Desk can play back and download accepted cleared cuts after reload.
 */
function openMediaStore() {
  if (typeof indexedDB === "undefined") {
    const map = new Map();
    return {
      async put(key, val) { map.set(key, val); },
      async get(key) { return map.get(key) || null; },
      async getAll() { return Array.from(map.values()); },
    };
  }
  const opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(MEDIA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("editions")) {
        req.result.createObjectStore("editions", { keyPath: "intentId" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return {
    async put(_key, val) {
      const db = await opening;
      return new Promise((resolve, reject) => {
        const tx = db.transaction("editions", "readwrite");
        tx.objectStore("editions").put(val);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    },
    async get(key) {
      const db = await opening;
      return new Promise((resolve, reject) => {
        const tx = db.transaction("editions", "readonly");
        const req = tx.objectStore("editions").get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    },
    async getAll() {
      const db = await opening;
      return new Promise((resolve, reject) => {
        const tx = db.transaction("editions", "readonly");
        const req = tx.objectStore("editions").getAll();
        req.onsuccess = () => resolve(req.result || []);
        req.onerror = () => reject(req.error);
      });
    },
  };
}

export class StudioPage {
  constructor() {
    this.stateVersion = 0;
    this.selectedCutId = "promo_teaser";
    this.complianceRecords = [];
    this.ledger = createOwnerLedger("harborlight-studio-v1");
    this.mediaStore = openMediaStore();
    this.acceptedSnapshot = { mutationCount: 0, versions: {}, records: [], keyThumbprint: "" };
    this.audioUrls = [];
  }

  initDom() {
    if (typeof document === "undefined") return;
    const originPill = document.querySelector("#studio-origin-pill");
    if (originPill) {
      originPill.textContent = window.location.origin;
    }
    const narratorLink = document.querySelector("#switch-to-narrator");
    if (narratorLink) {
      narratorLink.href = STUDIO_CONFIG.callerPageUrl;
    }

    const selectEl = document.querySelector("#selected-cut-select");
    const draftBtn = document.querySelector("#select-draft-btn");
    const form = document.querySelector("#compliance-form");
    const refreshBtn = document.querySelector("#refresh-ledger-btn");

    draftBtn?.addEventListener("click", () => {
      const cutId = selectEl ? selectEl.value : "promo_teaser";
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
        reason: `Unknown cut "${cutId}". Choose radio_feature or promo_teaser.`,
      };
    }
    this.selectedCutId = cut.cutId;
    this.stateVersion += 1;
    const origSamples = cut.clips.reduce((acc, c) => acc + (c.endSample - c.startSample), 0);
    const origSec = Number((origSamples / cut.sampleRate).toFixed(3));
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
      message: `Selected ${cut.cutId} (${origSec}s across ${cut.clips.length} clip(s); broadcast slot requires ${cut.minDurationSec}–${cut.maxDurationSec}s).`,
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
        reason: "Producer compliance note must be between 3 and 240 characters.",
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
        `Recorded studio compliance ${record.signOffId} for ${record.editionId} (Rev ${record.revision}): "${record.producerNote}".`,
        "ok",
      );
    }
    return {
      ok: true,
      ...record,
      message: `Recorded compliance sign-off ${record.signOffId} at Revision ${record.revision}.`,
    };
  }

  async refreshAcceptedLedger() {
    try {
      const stats = await this.ledger.getStats();
      this.acceptedSnapshot = stats;
      const mediaEntries = await this.mediaStore.getAll();
      const mediaByIntent = new Map(mediaEntries.map((m) => [m.intentId, m]));
      if (typeof document !== "undefined") {
        await this.renderAcceptedLedger(stats, mediaByIntent);
      }
      return stats;
    } catch (error) {
      console.error("Failed to refresh studio ledger", error);
      return this.acceptedSnapshot;
    }
  }

  renderStateVersion() {
    const el = document.querySelector("#studio-state-version");
    if (el) el.textContent = `State v${this.stateVersion}`;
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
      head.style.display = "flex";
      head.style.justifyContent = "space-between";
      head.style.gap = "8px";
      head.style.alignItems = "baseline";
      const h3 = document.createElement("h3");
      h3.textContent = cut.title;
      const tag = document.createElement("span");
      tag.className = cut.cutId === "promo_teaser" ? "pill pill-amber" : "pill";
      tag.textContent = cut.purpose;
      head.append(h3, tag);

      const meta = document.createElement("div");
      meta.className = "cut-meta";
      const totalSamples = cut.clips.reduce((s, c) => s + (c.endSample - c.startSample), 0);
      const durSec = (totalSamples / cut.sampleRate).toFixed(2);
      meta.textContent = `${cut.broadcastSlot} · ${durSec}s · Slot ${cut.minDurationSec}–${cut.maxDurationSec}s · Rev ${cut.revision}`;

      const table = document.createElement("table");
      table.className = "clip-table";
      const thead = document.createElement("thead");
      const thr = document.createElement("tr");
      for (const label of ["Clip", "Source Seconds", "48 kHz Samples"]) {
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
        td3.textContent = `[${clip.startSample.toLocaleString()}, ${clip.endSample.toLocaleString()})`;
        tr.append(td1, td2, td3);
        tbody.append(tr);
      }
      table.append(thead, tbody);

      card.append(head, meta, table);
      if (cut.producerNote) {
        const note = document.createElement("p");
        note.style.margin = "8px 0 0";
        note.style.fontSize = "0.82rem";
        note.style.color = "var(--amber)";
        note.textContent = `Producer note: ${cut.producerNote}`;
        card.append(note);
      }
      list.append(card);
    }
  }

  async renderAcceptedLedger(stats, mediaByIntent) {
    for (const url of this.audioUrls) {
      try { URL.revokeObjectURL(url); } catch { /* ignore */ }
    }
    this.audioUrls = [];

    const mutEl = document.querySelector("#metric-mutations");
    const edEl = document.querySelector("#metric-editions");
    const dupEl = document.querySelector("#metric-duplicates");
    if (mutEl) mutEl.textContent = String(stats.mutationCount);
    if (edEl) edEl.textContent = String(stats.records.length);
    if (dupEl) dupEl.textContent = String(Math.max(0, stats.mutationCount - stats.records.length));

    const container = document.querySelector("#accepted-editions-list");
    if (!container) return;
    container.replaceChildren();

    if (!stats.records.length) {
      const p = document.createElement("p");
      p.className = "status-banner";
      p.textContent = "No cleared narrator packages committed yet. Withdraw Cue 3 on Origin A (Narrator Vault) and deliver the cleared package to see verified WAV cuts and ECDSA P-256 receipts here.";
      container.append(p);
      return;
    }

    for (const rec of [...stats.records].reverse()) {
      const box = document.createElement("div");
      box.className = "accepted-item";

      const top = document.createElement("div");
      top.style.display = "flex";
      top.style.flexWrap = "wrap";
      top.style.justifyContent = "space-between";
      top.style.gap = "8px";
      const title = document.createElement("strong");
      title.textContent = `Edition ${rec.payload?.editionId || rec.resource} · Owner v${rec.resultVersion}`;
      const badge = document.createElement("span");
      badge.className = "pill pill-emerald";
      badge.textContent = `Mutation #${rec.mutationCount} · P-256 Signed`;
      top.append(title, badge);

      const meta = document.createElement("p");
      meta.className = "mono";
      meta.style.fontSize = "0.77rem";
      meta.style.margin = "6px 0";
      meta.style.color = "var(--muted)";
      const cutCount = Array.isArray(rec.payload?.cuts) ? rec.payload.cuts.length : 0;
      meta.textContent = `Intent ${rec.intentId.slice(0, 12)}… · ${cutCount} cleared cut(s) · Excised ${(rec.payload?.totalExcisedSamples || 0).toLocaleString()} forbidden samples · Forbidden surviving: 0 · Key ${stats.keyThumbprint.slice(0, 12)}…`;
      box.append(top, meta);

      const media = mediaByIntent.get(rec.intentId);
      if (media && Array.isArray(media.cuts)) {
        for (const cut of media.cuts) {
          const cutRow = document.createElement("div");
          cutRow.style.marginTop = "8px";
          cutRow.style.paddingTop = "8px";
          cutRow.style.borderTop = "1px dashed #b9dfcd";

          const cutLabel = document.createElement("div");
          cutLabel.style.fontSize = "0.84rem";
          cutLabel.style.fontWeight = "600";
          cutLabel.textContent = `${cut.title} (${cut.outputDurationSec}s · WAV SHA-256 ${cut.wavSha256.slice(0, 14)}… · 0 metadata chunks)`;
          cutRow.append(cutLabel);

          if (cut.wavBytes) {
            const blob = new Blob([cut.wavBytes], { type: "audio/wav" });
            const url = URL.createObjectURL(blob);
            this.audioUrls.push(url);
            const audio = document.createElement("audio");
            audio.controls = true;
            audio.src = url;
            cutRow.append(audio);
          }

          if (cut.vttText) {
            const pre = document.createElement("pre");
            pre.className = "vtt-pre";
            pre.textContent = cut.vttText;
            cutRow.append(pre);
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
