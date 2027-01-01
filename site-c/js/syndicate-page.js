// SPDX-License-Identifier: Apache-2.0
// Page controller for Site C (Northquay Podcast Syndicate).
// The page's buttons and site-actions.js both call these methods.

import { SYNDICATE_CONFIG } from "./config.js";
import { auditEditions, playableWav } from "./edition-audit.js";
import {
  cutsForRevision,
  durationOf,
  evaluateWithdrawal,
  EXCLUSIVITY_RULE,
  getSyndicatePlanSnapshot,
  getSyndicateTermsSnapshot,
  readLiveRevision,
  REVISION_KEY,
  REVISIONS,
  SOURCE_CUES,
  SYNDICATE_CATALOG,
  TOTAL_SAMPLES,
  writeLiveRevision,
} from "./syndicate-data.js";
import { createOwnerLedger } from "../witness/owner-adapter.mjs";

function el(tag, className = "", text = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const seconds = (samples) => (samples / SYNDICATE_CATALOG.sampleRate).toFixed(2);

export class SyndicatePage {
  /** `environment` lets tests supply storage. Browsers use localStorage and document.cookie. */
  constructor({ environment } = {}) {
    this.environment = environment;
    this.live = readLiveRevision(environment);
    this.stateVersion = 0;
    this.clearanceRecords = [];
    this.ledger = createOwnerLedger("northquay-syndicate-v1");
    this.acceptedSnapshot = { mutationCount: 0, versions: {}, records: [], keyThumbprint: "" };
    this.audioUrls = [];
  }

  get revision() {
    return this.live.revision;
  }

  /** Picks up a revision published in another tab. Any change makes earlier versions stale. */
  syncRevision() {
    const live = readLiveRevision(this.environment);
    // Without storage, this tab's own choice is all there is. Keep it.
    if (live.revisionSource === "published_default" && this.live.revisionSource === "this_tab") return false;
    const changed = live.revision !== this.live.revision;
    this.live = live;
    if (changed) {
      this.stateVersion += 1;
      if (typeof document !== "undefined") this.renderRevision();
    }
    return changed;
  }

  latestClearance() {
    const latest = this.clearanceRecords.at(-1);
    return latest ? { ...latest, current: latest.revision === this.revision } : null;
  }

  getPlan(edition = "all") {
    this.syncRevision();
    const snapshot = getSyndicatePlanSnapshot(edition, this.live);
    if (!snapshot.ok) return snapshot;
    return {
      ...snapshot,
      source: "syndicate_page",
      version: this.stateVersion,
      stateVersion: this.stateVersion,
      clearanceCount: this.clearanceRecords.length,
      latestClearance: this.latestClearance(),
      ownerMutationCount: this.acceptedSnapshot.mutationCount,
      narratorVaultLink: SYNDICATE_CONFIG.callerPageUrl,
    };
  }

  getTerms() {
    this.syncRevision();
    return {
      ...getSyndicateTermsSnapshot(this.live),
      version: this.stateVersion,
      stateVersion: this.stateVersion,
      savedEditionsCount: this.acceptedSnapshot.records.length,
      ownerMutationCount: this.acceptedSnapshot.mutationCount,
      ownerKeyThumbprint: this.acceptedSnapshot.keyThumbprint || null,
      narratorVaultLink: SYNDICATE_CONFIG.callerPageUrl,
    };
  }

  selectRevision(revision) {
    if (!REVISIONS.includes(revision)) {
      return { ok: false, field: "revision", reason: `Unknown revision "${revision}". Choose ${REVISIONS.join(" or ")}.` };
    }
    this.syncRevision();
    if (revision === this.revision) {
      return { ok: true, changed: false, revision, stateVersion: this.stateVersion, staleClearances: 0, message: `Revision ${revision} is already live.` };
    }
    const staleClearances = this.clearanceRecords.filter((r) => r.revision === this.revision).length;
    const saved = writeLiveRevision(revision, this.environment);
    this.live = { revision, revisionSource: saved ? "first_party_storage" : "this_tab" };
    this.stateVersion += 1;
    const change = revision === 3 ? "The social audiogram is now in the plan." : "The social audiogram is no longer in the plan.";
    const message = [
      `Revision ${revision} is live. ${change} Approvals for the previous revision are out of date.`,
      saved ? "" : "This browser blocked storage, so the change lasts only until you close or reload this page.",
    ].filter(Boolean).join(" ");
    if (typeof document !== "undefined") {
      this.renderRevision();
      this.setBanner("#revision-feedback", message, saved ? "ok" : "warn");
    }
    return {
      ok: true,
      changed: true,
      revision,
      savedInBrowser: saved,
      stateVersion: this.stateVersion,
      staleClearances,
      cutIds: cutsForRevision(revision).map((c) => c.cutId),
      message,
    };
  }

  checkClearance(args) {
    this.syncRevision();
    if (!args || typeof args !== "object") {
      return { ok: false, reason: "The clearance has no details." };
    }
    if (args.editionId !== SYNDICATE_CATALOG.editionId) {
      return { ok: false, field: "editionId", reason: `Unknown edition "${args.editionId}". Expected "${SYNDICATE_CATALOG.editionId}".` };
    }
    const editorNote = typeof args.editorNote === "string" ? args.editorNote.trim() : "";
    if (editorNote.length < 3 || editorNote.length > 240) {
      return { ok: false, field: "editorNote", reason: "Enter a note of 3 to 240 characters." };
    }
    if (!Number.isInteger(args.expectedVersion) || args.expectedVersion !== this.stateVersion) {
      return {
        ok: false,
        field: "expectedVersion",
        reason: `Stale state version ${args.expectedVersion}. The current version is ${this.stateVersion}, and Revision ${this.revision} is live. Read the plan again before recording a clearance.`,
      };
    }
    return {
      ok: true,
      editionId: args.editionId,
      editorNote,
      revision: this.revision,
      termsVersion: SYNDICATE_CATALOG.termsVersion,
      expectedVersion: this.stateVersion,
    };
  }

  recordClearance(args) {
    const check = this.checkClearance(args);
    if (!check.ok) return check;
    this.stateVersion += 1;
    const record = {
      clearanceId: `NQ-CLEARANCE-${String(this.clearanceRecords.length + 1).padStart(3, "0")}`,
      editionId: check.editionId,
      revision: check.revision,
      termsVersion: check.termsVersion,
      editorNote: check.editorNote,
      recordedAt: new Date().toISOString(),
      stateVersion: this.stateVersion,
    };
    this.clearanceRecords.push(record);
    const message = `Clearance recorded for Revision ${record.revision}.`;
    if (typeof document !== "undefined") {
      this.renderClearances();
      this.setBanner("#clearance-feedback", message, "ok");
    }
    return { ok: true, ...record, message };
  }

  async refreshLedger() {
    try {
      this.acceptedSnapshot = await this.ledger.getStats();
      if (typeof document !== "undefined") this.renderLedger(this.acceptedSnapshot);
    } catch (error) {
      console.error("Could not read the ledger", error);
      if (typeof document !== "undefined") {
        document.querySelector("#accepted-editions-list")?.replaceChildren(
          el("p", "status-banner err", "This browser wouldn’t open the ledger. Check that site storage is allowed, then refresh."),
        );
      }
    }
    return this.acceptedSnapshot;
  }

  // ----- Page -----

  initDom() {
    document.querySelector("#syndicate-origin-pill").title = window.location.origin;
    document.querySelector("#switch-to-narrator").href = SYNDICATE_CONFIG.callerPageUrl;

    for (const button of document.querySelectorAll("[data-revision]")) {
      button.addEventListener("click", () => this.selectRevision(Number(button.dataset.revision)));
    }
    document.querySelector("#clearance-form").addEventListener("submit", (event) => {
      event.preventDefault();
      const input = document.querySelector("#editor-note-input");
      // The form approves what is on screen, so it sends the version the page last drew.
      const result = this.recordClearance({
        editionId: SYNDICATE_CATALOG.editionId,
        editorNote: input.value,
        expectedVersion: this.renderedVersion,
      });
      if (result.ok) {
        input.value = "";
      } else {
        const reason = result.field === "expectedVersion"
          ? `Revision ${this.revision} went live in another tab. Check the cuts again, then record your clearance.`
          : result.reason;
        this.setBanner("#clearance-feedback", reason, "err");
      }
    });
    document.querySelector("#refresh-ledger-btn").addEventListener("click", () => void this.refreshLedger());
    window.addEventListener("storage", (event) => {
      if (event.key !== REVISION_KEY && event.key !== null) return;
      if (this.syncRevision()) {
        this.setBanner("#revision-feedback", `Revision ${this.revision} was published in another tab. Approvals for the previous revision are out of date.`, "warn");
      }
    });

    this.renderRevision();
    void this.refreshLedger();
  }

  setBanner(selector, text, kind = "") {
    const banner = document.querySelector(selector);
    if (!banner) return;
    banner.textContent = text;
    banner.className = `status-banner${kind ? ` ${kind}` : ""}`;
  }

  renderRevision() {
    for (const node of document.querySelectorAll("[data-live-revision]")) {
      node.textContent = `Revision ${this.revision}`;
    }
    for (const button of document.querySelectorAll("[data-revision]")) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.revision) === this.revision));
    }
    this.renderCuts();
    this.renderRepairs();
    this.renderClearances();
  }

  renderTape(cut) {
    const tape = el("div", "tape");
    tape.setAttribute("role", "img");
    const used = new Set(cut.clips.map((c) => c.cueId));
    const names = cut.clips.map((c) => SOURCE_CUES[c.cueId].number);
    tape.setAttribute("aria-label", `Uses sentences ${names.join(", ")} of 5. Sentence 1 is reserved.`);
    for (const [cueId, cue] of Object.entries(SOURCE_CUES)) {
      const state = used.has(cueId) ? "used" : cueId === EXCLUSIVITY_RULE.cueId ? "reserved" : "";
      const part = el("span", `tape-part ${state}`.trim(), String(cue.number));
      part.style.left = `${(cue.startSample / TOTAL_SAMPLES) * 100}%`;
      part.style.width = `${((cue.endSample - cue.startSample) / TOTAL_SAMPLES) * 100}%`;
      tape.append(part);
    }
    return tape;
  }

  renderCuts() {
    const list = document.querySelector("#cut-list");
    if (!list) return;
    list.replaceChildren();
    for (const cut of cutsForRevision(this.revision)) {
      const card = el("article", "cut-card");
      const head = el("div", "cut-head");
      head.append(el("h3", "", cut.title), el("span", "pill", `${cut.minDurationSec}–${cut.maxDurationSec} s`));
      const meta = el("p", "cut-meta", `${cut.feed} · ${durationOf(cut.clips).toFixed(2)} s`);

      const table = el("table", "clip-table");
      const headRow = el("tr");
      for (const label of ["Clip", "From tape", "Length"]) {
        const th = el("th", "", label);
        th.scope = "col";
        headRow.append(th);
      }
      const thead = el("thead");
      thead.append(headRow);
      const tbody = el("tbody");
      for (const c of cut.clips) {
        const row = el("tr");
        const range = el("td", "num", `${seconds(c.startSample)}–${seconds(c.endSample)} s`);
        range.title = `Samples ${c.startSample.toLocaleString("en")} to ${c.endSample.toLocaleString("en")} (exclusive)`;
        row.append(el("td", "", `Sentence ${SOURCE_CUES[c.cueId].number}`), range, el("td", "num", `${seconds(c.endSample - c.startSample)} s`));
        tbody.append(row);
      }
      table.append(thead, tbody);
      card.append(head, meta, this.renderTape(cut), table);
      list.append(card);
    }
  }

  renderRepairs() {
    const list = document.querySelector("#repair-list");
    if (!list) return;
    list.replaceChildren();
    for (const cut of cutsForRevision(this.revision)) {
      const { unrepaired, repairs } = evaluateWithdrawal(cut);
      const block = el("div", "repair-block");
      block.append(el("h3", "", cut.title));
      block.append(el("p", "cut-meta", unrepaired.ok
        ? `Without Sentence 3 it runs ${unrepaired.durationSec.toFixed(2)} s and needs no repair.`
        : `Without Sentence 3 it runs ${unrepaired.durationSec.toFixed(2)} s, ${unrepaired.shortfallSec.toFixed(2)} s under the ${cut.minDurationSec} s minimum.`));
      const rows = el("ul", "repair-rows");
      for (const repair of repairs) {
        const row = el("li", repair.ok ? "accepted" : "refused");
        const why = {
          EXCLUSIVITY_CONFLICT: "Reserved for another publisher’s trailer.",
          NOT_PREAPPROVED: "Fits the length, but it isn’t our approved repair.",
          CLEARED: `Fits the ${cut.minDurationSec}–${cut.maxDurationSec} s limit.`,
        }[repair.code] || repair.reason;
        const text = el("div");
        text.append(el("strong", "", `Add Sentence ${SOURCE_CUES[repair.cueId].number}`), el("span", "", why));
        row.append(text, el("span", "num", `${repair.durationSec.toFixed(2)} s`), el("span", `pill ${repair.ok ? "pill-ok" : "pill-no"}`, repair.ok ? "Accepted" : "Refused"));
        rows.append(row);
      }
      block.append(rows);
      list.append(block);
    }
  }

  renderClearances() {
    this.renderedVersion = this.stateVersion;
    const version = document.querySelector("#syndicate-state-version");
    if (version) version.textContent = `Version ${this.stateVersion}`;
    const list = document.querySelector("#clearance-list");
    if (!list) return;
    list.replaceChildren();
    for (const record of [...this.clearanceRecords].reverse()) {
      const current = record.revision === this.revision;
      const item = el("li", "clearance");
      const text = el("div");
      text.append(el("strong", "", `${record.clearanceId} · Revision ${record.revision}`), el("span", "", record.editorNote));
      item.append(text, el("span", `pill ${current ? "pill-ok" : "pill-no"}`, current ? "Current" : "Out of date"));
      list.append(item);
    }
  }

  renderLedger(stats) {
    for (const url of this.audioUrls) URL.revokeObjectURL(url);
    this.audioUrls = [];
    const audit = auditEditions(stats);
    document.querySelector("#metric-mutations").textContent = String(stats.mutationCount);
    document.querySelector("#metric-editions").textContent = String(stats.records.length);
    document.querySelector("#metric-duplicates").textContent = String(audit.duplicates);

    const container = document.querySelector("#accepted-editions-list");
    container.replaceChildren();
    if (audit.countMismatch || audit.duplicates) {
      const warning = el("p", "status-banner err", [
        audit.countMismatch && "The save count differs from the number of ledger entries.",
        audit.duplicates && "Duplicate deliveries found. Check the ledger before publishing.",
      ].filter(Boolean).join(" "));
      warning.setAttribute("role", "alert");
      container.append(warning);
    }
    if (!stats.records.length) {
      container.append(el("p", "status-banner", "No editions saved yet. When a narrator sends a cleared edition and you accept it, you can play it here."));
      return;
    }
    for (const record of [...stats.records].reverse()) {
      container.append(this.renderEdition(record, audit.missingAudio.has(record)));
    }
  }

  renderEdition(record, missingAudio) {
    const box = el("article", "accepted-item");
    const top = el("div", "cut-head");
    const badge = el("span", "pill pill-ok", "Signed receipt");
    const flagMissing = () => {
      badge.className = "pill pill-no";
      badge.textContent = "Audio missing or damaged";
    };
    if (missingAudio) flagMissing();
    top.append(el("h3", "", `Mill Street Bakery · Edition ${record.resultVersion}`), badge);
    const removed = seconds(record.payload?.totalExcisedSamples || 0);
    box.append(top, el("p", "cut-meta", `Approved for Revision ${record.payload?.studioRevision ?? "unknown"} · ${removed} s removed`));
    for (const cut of record.attachment?.cuts || []) {
      if (!cut) continue;
      const row = el("div", "accepted-cut");
      row.append(el("h4", "", `${cut.title} · ${cut.outputDurationSec} s`));
      if (playableWav(cut.wavBytes)) {
        const url = URL.createObjectURL(new Blob([cut.wavBytes], { type: "audio/wav" }));
        this.audioUrls.push(url);
        const audio = el("audio");
        audio.controls = true;
        audio.setAttribute("aria-label", cut.title);
        audio.addEventListener("error", flagMissing, { once: true });
        audio.src = url;
        row.append(audio);
      }
      if (cut.vttText) {
        const details = el("details");
        details.append(el("summary", "", "View timed captions"), el("pre", "vtt-pre", cut.vttText));
        row.append(details);
      }
      box.append(row);
    }
    return box;
  }
}

export class SyndicateApp {
  static page = new SyndicatePage();
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => SyndicateApp.page.initDom(), { once: true });
  } else {
    SyndicateApp.page.initDom();
  }
}
