// SPDX-License-Identifier: Apache-2.0
// Personal recordings never enter the studio package, draft or assistant state.
import {
  SAMPLE_RATE, computeWaveformPeaks, encodePcm16MonoWav, normalizeIntervals,
  redactAllCuts, sha256BytesHex, subtractForbiddenIntervals,
} from "./pcm-redactor.js";

export async function decodeRecording(file) {
  // decodeAudioData resamples to the context rate, independent of the output device.
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    const audio = await context.decodeAudioData(await file.arrayBuffer());
    if (!audio.length || audio.sampleRate !== SAMPLE_RATE) throw new Error("Invalid audio format");
    const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
    const samples = new Int16Array(audio.length);
    for (let i = 0; i < samples.length; i++) {
      let sum = 0;
      for (const channel of channels) sum += channel[i];
      samples[i] = Math.max(-32768, Math.min(32767, Math.round(sum * 32768 / channels.length)));
    }
    const wavBytes = encodePcm16MonoWav(samples);
    const sourceFingerprint = await sha256BytesHex(wavBytes);
    return {
      masterWav: { samples, sampleRate: SAMPLE_RATE, sampleCount: samples.length,
        channels: 1, bitsPerSample: 16, durationSec: samples.length / SAMPLE_RATE },
      wavBytes, sourceFingerprint, peaks: computeWaveformPeaks(samples, 280),
    };
  } finally {
    await context.close();
  }
}

function timedSpan(startSample, endSample) {
  return { startSample, endSample, startSec: startSample / SAMPLE_RATE, endSec: endSample / SAMPLE_RATE };
}

function timestamp(text) {
  const match = /^(?:(\d+):)?(\d{1,2}):([0-5]\d)[.,](\d{1,3})$/.exec(text);
  if (!match || +match[2] > 59) throw new Error("Invalid caption timestamp");
  const ms = ((Number(match[1] || 0) * 60 + +match[2]) * 60 + +match[3]) * 1000 + Number(match[4].padEnd(3, "0"));
  return ms * (SAMPLE_RATE / 1000);
}

export function recordingCues(sampleCount, transcript = null) {
  if (transcript === null) {
    const count = Math.min(5, sampleCount);
    return Array.from({ length: count }, (_, i) => ({
      ...timedSpan(Math.floor(i * sampleCount / count), Math.floor((i + 1) * sampleCount / count)),
      id: "segment-" + (i + 1), text: "Segment " + (i + 1),
    }));
  }
  const cues = [];
  const blocks = transcript.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n+/);
  for (const block of blocks) {
    const lines = block.trim().split("\n");
    if (/^(WEBVTT|NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
    if (!lines[0].includes("-->")) lines.shift(); // SRT number or WebVTT identifier
    const timing = /^(\S+)\s+-->\s+(\S+)/.exec(lines.shift()?.trim());
    if (!timing || !lines.length) throw new Error("Invalid caption block");
    const start = timestamp(timing[1]), end = Math.min(sampleCount, timestamp(timing[2]));
    if (start >= end) throw new Error("Caption outside this recording");
    cues.push({ ...timedSpan(start, end), id: "caption-" + (cues.length + 1), text: lines.join("\n") });
  }
  if (!cues.length) throw new Error("No timed captions");
  return cues.sort((a, b) => a.startSample - b.startSample);
}

export function recordingPlans(sampleCount, cues, withdrawals) {
  const full = { startSample: 0, endSample: sampleCount };
  // The promo pairs the chosen hook with the closing line. Start at the middle
  // until a selection is made. Merge overlaps to count each sample just once.
  const hooks = withdrawals.length ? withdrawals : [cues[Math.floor(cues.length / 2)]];
  const highlights = [...hooks, cues.at(-1)];
  const allowed = subtractForbiddenIntervals(0, sampleCount, normalizeIntervals(withdrawals, sampleCount)).keptSpans;
  if (allowed.length && !allowed.some(span => highlights.some(h =>
    h.startSample < span.endSample && h.endSample > span.startSample))) {
    const next = allowed[0];
    highlights.push({ startSample: next.startSample, endSample: Math.min(next.endSample, next.startSample + 5 * SAMPLE_RATE) });
  }
  return [
    { cutId: "full_release", title: "Full Release Cut", purpose: "radio_documentary",
      sampleRate: SAMPLE_RATE, clips: [{ clipId: "full", ...full }] },
    { cutId: "highlight_promo", title: "Highlight Promo Cut", purpose: "promo_teaser", sampleRate: SAMPLE_RATE,
      clips: normalizeIntervals(highlights, sampleCount).map((span, i) => ({ ...span, clipId: "quote-" + i })) },
  ];
}

const byId = id => document.getElementById(id);
const range = span => span.startSec.toFixed(3) + "–" + span.endSec.toFixed(3) + " s";

export class LocalEditor {
  constructor(page) {
    this.page = page;
    this.recording = null;
    this.spans = new Map();
    this.protectedSpans = new Map();
    this.generation = 0;
    this.audio = byId("byo-audio-input");
    this.captions = byId("byo-vtt-input");
    this.player = byId("master-audio-player");
    this.canvas = byId("master-waveform");
    if (!this.audio || !this.captions || !this.player || !this.canvas) return;
    this.audio.addEventListener("change", () => {
      if (!this.audio.files.length) return;
      if (this.active) this.captions.value = "";
      void this.load();
    });
    this.captions.addEventListener("change", () => void this.load());
    this.audio.disabled = this.captions.disabled = false;
    byId("byo-return-btn")?.addEventListener("click", () => this.restoreTape());
    byId("byo-protect-btn")?.addEventListener("click", () => {
      if (!this.selection) return;
      const key = this.spanKey(this.selection);
      this.spans.delete(key);
      this.protectedSpans.set(key, this.selection);
      this.select(null);
      void this.rebuild();
    });
    byId("byo-mark-btn")?.addEventListener("click", () => {
      if (!this.selection) return;
      const key = this.spanKey(this.selection);
      this.protectedSpans.delete(key);
      this.spans.set(key, this.selection);
      this.select(null);
      void this.rebuild();
    });
    this.bindSelection();
  }

  get active() { return Boolean(this.recording); }

  async load() {
    const file = this.audio.files[0];
    if (!file) return; // Captions may be chosen before audio.
    const generation = ++this.generation;
    const status = byId("byo-status");
    status.textContent = "Reading the recording in this browser…";
    try {
      if (file !== this.sourceFile) {
        this.sourceFile = file;
        this.decoding = decodeRecording(file);
      }
      const recording = await this.decoding;
      if (generation !== this.generation) return;
      let cues;
      let captionWarning = "";
      try {
        const transcript = this.captions.files[0];
        cues = recordingCues(recording.masterWav.sampleCount, transcript ? await transcript.text() : null);
      } catch {
        if (generation !== this.generation) return;
        captionWarning = "Captions didn’t match the recording. Using five timed segments instead. ";
        this.captions.value = "";
        cues = recordingCues(recording.masterWav.sampleCount);
      }
      if (generation !== this.generation) return;
      if (this.recording?.sourceFingerprint !== recording.sourceFingerprint) {
        this.spans.clear();
        this.protectedSpans.clear();
      }
      this.recording = recording;
      this.cues = cues;
      this.page.stopPreview?.();
      if (this.url) URL.revokeObjectURL(this.url);
      this.url = URL.createObjectURL(new Blob([recording.wavBytes], { type: "audio/wav" }));
      this.player.src = this.url;
      this.player.setAttribute("aria-label", "Your original recording");
      document.body.classList.add("local-recording");
      document.querySelector(".brand")?.setAttribute("href", "#stage-what-i-said");
      const retBtn = byId("byo-return-btn");
      if (retBtn) retBtn.hidden = false;
      const selBox = byId("byo-selection");
      if (selBox) selBox.hidden = false;
      const waveStatus = byId("master-wave-status");
      if (waveStatus) waveStatus.textContent = "Your recording · " + recording.masterWav.durationSec.toFixed(2) + " s";
      const metaBadge = byId("master-meta-badge");
      if (metaBadge) {
        metaBadge.textContent = "Stays in this browser · SHA-256 " + recording.sourceFingerprint.slice(0, 12);
        metaBadge.title = recording.sourceFingerprint;
      }
      status.textContent = captionWarning + "Local only (0 uploads). Drag across the waveform to protect a quote or cut out a private span.";
      this.select(null);
      await this.rebuild();
    } catch {
      if (generation !== this.generation) return;
      status.textContent = "Couldn’t open this recording. Choose audio your browser can decode.";
      this.audio.value = "";
    }
  }

  restoreTape() {
    ++this.generation;
    this.page.stopPreview?.();
    this.player.src = this.page.masterUrl;
    this.player.setAttribute("aria-label", "Original school vote statement");
    if (this.url) URL.revokeObjectURL(this.url);
    this.recording = this.cues = this.selection = this.plans = this.url = null;
    this.sourceFile = this.decoding = null;
    this.spans.clear();
    this.protectedSpans.clear();
    this.audio.value = this.captions.value = "";
    const status = byId("byo-status");
    if (status) status.textContent = "Audio and captions stay in this tab. Download your edits before leaving.";
    const retBtn = byId("byo-return-btn");
    const selBox = byId("byo-selection");
    if (retBtn) retBtn.hidden = true;
    if (selBox) selBox.hidden = true;
    const waveStatus = byId("master-wave-status");
    if (waveStatus && this.page.masterWav) waveStatus.textContent = "Original recording · " + this.page.masterWav.durationSec.toFixed(2) + " s";
    const metaBadge = byId("master-meta-badge");
    if (metaBadge) {
      metaBadge.textContent = "Hidden file tags stripped on export";
      metaBadge.removeAttribute("title");
    }
    byId("cue-list")?.replaceChildren();
    document.body.classList.remove("local-recording");
    document.querySelector(".brand")?.setAttribute("href", "#hero-heading");
    this.page.renderAll?.();
    this.page.setFeedback?.("Returned to the school vote recording.", "ok");
  }

  spanKey(span) { return span.startSample + "-" + span.endSample; }

  select(span) {
    this.selection = span;
    const timeEl = byId("byo-selection-time");
    if (timeEl) timeEl.textContent = span ? range(span) : "Drag across the waveform to select a span";
    const markBtn = byId("byo-mark-btn");
    if (markBtn) markBtn.disabled = !span;
    const protBtn = byId("byo-protect-btn");
    if (protBtn) protBtn.disabled = !span;
    this.page.drawMasterWaveform?.();
  }

  bindSelection() {
    const canvas = this.canvas;
    const position = x => {
      const rect = canvas.getBoundingClientRect();
      return Math.max(0, Math.min(1, (x - rect.left) / rect.width));
    };
    let start = null;
    canvas.addEventListener("pointerdown", event => {
      if (!this.active || !event.isPrimary || event.button !== 0) return;
      canvas.setPointerCapture(event.pointerId);
      start = event.clientX;
    });
    const update = event => {
      if (start === null || !this.active || !event.isPrimary) return;
      const total = this.recording.masterWav.sampleCount;
      const a = Math.floor(position(Math.min(start, event.clientX)) * total);
      const b = Math.ceil(position(Math.max(start, event.clientX)) * total);
      this.select(b > a && Math.abs(start - event.clientX) >= 2 ? timedSpan(a, b) : null);
    };
    canvas.addEventListener("pointermove", update);
    canvas.addEventListener("pointerup", event => {
      if (!event.isPrimary) return;
      update(event);
      start = null;
    });
    canvas.addEventListener("pointercancel", () => { start = null; });
    canvas.addEventListener("click", event => {
      if (this.selection) return;
      const master = this.recording?.masterWav ?? this.page.masterWav;
      this.page.stopPreview?.();
      this.player.currentTime = position(event.clientX) * master.durationSec;
      void this.player.play().catch(() => this.page.setFeedback("Use the player to start playback.", "warn"));
    });
  }

  async reset() {
    this.spans.clear();
    this.protectedSpans.clear();
    this.select(null);
    await this.rebuild();
  }

  async rebuild() {
    const recording = this.recording;
    const spans = [...this.spans.values()];
    const keptWhole = [...this.protectedSpans.values()];
    const plans = recordingPlans(recording.masterWav.sampleCount, this.cues, spans);
    this.plans = plans;
    this.page.drawMasterWaveform?.();
    this.renderCues();
    this.page.renderDerivativeCuts?.(null);
    const result = await redactAllCuts({ masterWav: recording.masterWav, masterCues: this.cues,
      cutPlans: plans, withdrawnIntervals: spans });
    if (this.plans !== plans) return;
    this.page.renderDerivativeCuts?.(result, { localProtected: keptWhole });
    const parts = [];
    if (keptWhole.length) parts.push(`${keptWhole.length} protected span(s) kept intact`);
    if (spans.length) parts.push(`${(result.cuts[0].excisedSamples / SAMPLE_RATE).toFixed(2)} s cut out cleanly`);
    this.page.setFeedback?.(
      parts.length
        ? `Your local recording updated: ${parts.join(" · ")}. Listen or download below.`
        : "Your recording is loaded locally (0 uploads). Mark a span to protect whole or cut out.",
      "ok",
    );
  }

  renderCues() {
    const list = byId("cue-list");
    if (!list) return;
    const cueKeys = new Set(this.cues.map(c => this.spanKey(c)));
    const extras = [...this.spans.values(), ...this.protectedSpans.values()].filter(span => !cueKeys.has(this.spanKey(span)));
    const rows = [...extras, ...this.cues].map(cue => {
      const key = this.spanKey(cue);
      const removed = this.spans.has(key);
      const keptWhole = this.protectedSpans.has(key);
      const row = document.createElement("div");
      row.className = "cue-row" + (removed ? " withdrawn" : keptWhole ? " protected" : "");
      const time = document.createElement("span");
      time.className = "cue-time";
      time.textContent = range(cue);
      const text = document.createElement("p");
      text.className = "cue-text";
      text.textContent = cue.text || "Selected span";
      const controls = document.createElement("div");
      controls.className = "cue-controls";
      const play = document.createElement("button");
      play.type = "button";
      play.className = "btn btn-secondary btn-sm";
      play.textContent = "Play";
      play.addEventListener("click", () => this.page.playCuePreview?.(cue));
      const prot = document.createElement("button");
      prot.type = "button";
      prot.className = "btn btn-sm " + (keptWhole ? "btn-mint" : "btn-secondary");
      prot.textContent = keptWhole ? "Kept whole ✓" : "Keep whole";
      prot.addEventListener("click", () => {
        if (keptWhole) this.protectedSpans.delete(key);
        else {
          this.spans.delete(key);
          this.protectedSpans.set(key, timedSpan(cue.startSample, cue.endSample));
        }
        this.select(null);
        void this.rebuild();
      });
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "btn btn-sm " + (removed ? "btn-secondary" : "btn-vermilion");
      toggle.dataset.toggleCue = cue.id || key;
      toggle.textContent = removed ? "Restore" : "Cut out";
      toggle.addEventListener("click", () => {
        if (removed) this.spans.delete(key);
        else {
          this.protectedSpans.delete(key);
          this.spans.set(key, timedSpan(cue.startSample, cue.endSample));
        }
        this.select(null);
        void this.rebuild();
      });
      controls.append(play, prot, toggle);
      row.append(time, text, controls);
      return row;
    });
    list.replaceChildren(...rows);
  }
}
