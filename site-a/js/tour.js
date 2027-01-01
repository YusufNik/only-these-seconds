// SPDX-License-Identifier: Apache-2.0
// The listening tour uses the same PCM exporter as the publisher checks.
import { computeWaveformPeaks, parsePcm16MonoWav, redactCutPlan, verifyProtectedQuotes } from "./pcm-redactor.js";
import { INTERVIEW_FIXTURE } from "./interview-data.js";

const cue = INTERVIEW_FIXTURE.cues[0];
const start = cue.notStartSample - cue.startSample;
const end = cue.notEndSample - cue.startSample;
const byId = id => globalThis.document?.getElementById?.(id);
const label = (id, text) => { const el = byId(id); if (el) el.textContent = text; };

// The contract displays the hundredth nearest the millisecond readout.
// Never use a display time for the cut or for a verification decision.
export function durationLabel(seconds) {
  return (Math.round(Math.round(seconds * 1000) / 10) / 100).toFixed(2) + " s";
}

export function drawWave(canvas, samples, highlights = [], color = "#18695f", peaks = null) {
  const ctx = canvas?.getContext?.("2d");
  if (!ctx) return;
  const { width, height } = canvas;
  ctx.clearRect(0, 0, width, height);
  if (!samples?.length) return;
  for (const span of highlights) {
    ctx.fillStyle = span.color;
    ctx.fillRect(width * span.startSample / samples.length, 0,
      width * (span.endSample - span.startSample) / samples.length, height);
  }
  peaks ??= computeWaveformPeaks(samples, Math.ceil(width / 6));
  const step = width / peaks.length;
  let max = 0.01;
  for (const peak of peaks) max = Math.max(max, peak);
  ctx.fillStyle = color;
  for (let i = 0; i < peaks.length; i++) {
    const size = Math.max(2, height * 0.94 * Math.sqrt(peaks[i] / max));
    ctx.fillRect(i * step, (height - size) / 2, Math.max(1, step * 0.63), size);
  }
}

export async function buildListeningPair(masterWav) {
  const cutPlan = { cutId: "quote_preview", purpose: "radio_bulletin", sampleRate: masterWav.sampleRate,
    clips: [{ clipId: "opening", startSample: cue.startSample, endSample: cue.endSample }] };
  const args = { masterWav, masterCues: INTERVIEW_FIXTURE.cues, protectedQuotes: [cue], cutPlan };
  const [orig, draft] = await Promise.all([
    redactCutPlan(args),
    redactCutPlan({ ...args, withdrawnIntervals: [{ startSample: cue.notStartSample, endSample: cue.notEndSample }] }),
  ]);
  for (const cut of [orig, draft]) {
    cut.check = verifyProtectedQuotes({ ...args, redactionResult: cut });
  }
  if (!orig.check.ok || draft.check.ok) throw new Error("The listening example failed its integrity check.");
  return { orig, draft };
}

export class ListeningTour {
  constructor(page, pair) {
    this.page = page;
    this.pair = pair;
    for (const key of ["orig", "draft"]) {
      byId("hero-play-" + key + "-btn")?.addEventListener("click", () => this.play([key]));
    }
    byId("hero-compare-btn")?.addEventListener("click", () => this.play(["orig", "draft"]));
    byId("hero-keep-whole-btn")?.addEventListener("click", async () => {
      this.stop();
      if (this.gap || !page.protections.has(cue.id)) {
        await page.setSentenceProtection({ cueId: cue.id, protected: true });
      }
      const stage = byId("stage-publishers");
      stage?.scrollIntoView?.({ behavior: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      byId("ask-cutline-btn")?.focus?.({ preventScroll: true });
    });
  }

  render({ keepPreview, repaired, protectedNow, withdrawn }) {
    // Before a real repair, the preview can demonstrate the requested whole
    // sentence. It never changes the publisher plan or unlocks delivery.
    const kept = !withdrawn && Boolean(keepPreview || repaired);
    const { orig, draft } = this.pair;
    this.tracks = { orig, draft: kept ? (repaired || orig) : draft };
    this.gap = !kept;
    const card = byId("hero-draft-card");
    card?.classList.toggle("kept", kept);
    card?.classList.toggle("blocked", !kept);
    label("hero-draft-flag", kept ? "Sentence intact" : "Word removed");
    label("hero-orig-time", durationLabel(orig.outputDurationSec));
    label("hero-draft-time", durationLabel(this.tracks.draft.outputDurationSec));
    label("hero-status-title", withdrawn ? "Sentence cut out of both editions." :
      repaired ? "Ready. The radio cut keeps your sentence whole." :
      kept ? "Your sentence is protected." :
      protectedNow ? 'Blocked. The word "not" is missing.' : 'Protection off. The word "not" is missing.');
    label("hero-status-reason", withdrawn ? "These examples still let you compare the editor’s proposal." :
      repaired ? "The sound and captions match your recording." :
      kept ? "This is your requested wording. Trim the pauses below to repair the radio cut." :
      "Use the whole sentence or leave it out.");
    label("hero-keep-whole-btn", kept && protectedNow ? "Review both editors" : "Keep my sentence whole");
    label("hero-compare-btn", kept ? "▶ Hear both clips" : "▶ Hear both · 5 seconds");
    label("hero-proof-detail", "The proposed edit removes " + (end - start).toLocaleString("en-US") +
      " samples (210 ms). We compare the surviving sound sample by sample and check the caption text and timing. A protected sentence can also be left out completely.");
    const original = parsePcm16MonoWav(orig.wavBytes).samples;
    const proposed = parsePcm16MonoWav(this.tracks.draft.wavBytes).samples;
    // Keep the two strips on one source time axis. Draw a gap where the
    // missing word was, but play the actual shortened WAV without padding.
    const aligned = kept ? proposed : new Int16Array(original.length);
    if (!kept) {
      aligned.set(proposed.subarray(0, start));
      aligned.set(proposed.subarray(start), end);
    }
    const word = { startSample: start, endSample: end, color: "#c7f2cf" };
    drawWave(byId("hero-orig-wave"), original, [word]);
    drawWave(byId("hero-draft-wave"), aligned,
      [{ ...word, color: kept ? word.color : "#ffcfbc" }], kept ? "#18695f" : "#b23d2c");
  }

  stop() {
    this.current?.pause();
    this.current = null;
    if (this.frame) cancelAnimationFrame(this.frame);
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    for (const key of ["orig", "draft"]) {
      byId(key === "orig" ? "hero-master-card" : "hero-draft-card")?.classList.remove("playing");
      const button = byId("hero-play-" + key + "-btn");
      if (button) { button.textContent = "▶"; button.setAttribute("aria-pressed", "false"); }
    }
  }

  play([key, ...next]) {
    const toggleOff = this.current && this.key === key && !next.length;
    this.page.stopPreview();
    if (toggleOff || this.page.localEditor?.active) return;
    const track = this.tracks[key];
    this.key = key;
    this.url = URL.createObjectURL(new Blob([track.wavBytes], { type: "audio/wav" }));
    const audio = this.current = new Audio(this.url);
    const cursor = byId("hero-" + key + "-cursor");
    const button = byId("hero-play-" + key + "-btn");
    byId(key === "orig" ? "hero-master-card" : "hero-draft-card")?.classList.add("playing");
    if (button) { button.textContent = "❚❚"; button.setAttribute("aria-pressed", "true"); }
    const update = () => {
      if (audio !== this.current) return;
      const sample = audio.currentTime * track.sampleRate;
      const pos = this.gap && key === "draft"
        ? (sample < start ? sample : sample + end - start) / this.pair.orig.keptSamples
        : sample / track.keptSamples;
      if (cursor) cursor.style.left = Math.min(100, pos * 100) + "%";
      this.frame = requestAnimationFrame(update);
    };
    audio.onended = () => {
      if (this.current !== audio) return;
      this.stop();
      if (next.length) this.play(next);
    };
    audio.play().then(update).catch(() => {
      if (this.current !== audio) return;
      this.stop();
      label("hero-status-reason", "Playback couldn’t start. Try the individual play buttons.");
    });
  }
}
