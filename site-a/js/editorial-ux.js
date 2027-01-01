// SPDX-License-Identifier: Apache-2.0
// Shared tactile UX layer for Only These Seconds (Origins A, B, C & Crash Recovery Lab):
//   - Pinned frosted masthead elevation + hairline reading progress ribbon
//   - Live Scroll-Spy active nav link + live stage status dots on Origin A
//   - Subtle spinning reel-to-reel tape logo while any audio plays
//   - Magnetic hover timecode cursor on waveforms + tactile hero word click-to-hear
//   - Smooth floating Back-to-Top button + effortless keyboard section traversal (1-4, H)

const prefersReduced = () =>
  typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("#agent-app, dialog[open]"));
}

function initPinnedHeaderAndProgress() {
  const header = document.querySelector(".origin-bar, .masthead");
  if (!header) return;

  // Inject crisp hairline reading progress bar right on bottom edge of pinned header
  let bar = header.querySelector(".nav-progress");
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "nav-progress";
    bar.setAttribute("aria-hidden", "true");
    const fill = document.createElement("div");
    fill.className = "nav-progress-fill";
    bar.appendChild(fill);
    header.appendChild(bar);
  }
  const fill = bar.querySelector(".nav-progress-fill");

  // Floating smooth Back-to-Top button
  let topBtn = document.getElementById("back-to-top-btn");
  if (!topBtn) {
    topBtn = document.createElement("button");
    topBtn.type = "button";
    topBtn.id = "back-to-top-btn";
    topBtn.className = "back-to-top";
    topBtn.setAttribute("aria-label", "Back to top");
    topBtn.innerHTML = '<span aria-hidden="true">↑</span> Top';
    topBtn.addEventListener("click", () => {
      window.scrollTo({ top: 0, behavior: prefersReduced() ? "auto" : "smooth" });
    });
    document.body.appendChild(topBtn);
  }

  // Collect nav links pointing to in-page sections
  const navLinks = [...header.querySelectorAll('nav a[href^="#"]')];
  const targets = navLinks
    .map((link) => {
      const id = link.getAttribute("href")?.slice(1);
      const section = id ? document.getElementById(id) : null;
      return section ? { link, section, id } : null;
    })
    .filter(Boolean);

  let rafId = 0;
  const syncScroll = () => {
    rafId = 0;
    const y = window.scrollY || 0;
    document.body.classList.toggle("is-scrolled", y > 10);
    topBtn.classList.toggle("visible", y > 460);

    const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const pct = Math.max(0, Math.min(100, (y / maxScroll) * 100));
    if (fill) fill.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;

    if (targets.length) {
      const offset = (header.getBoundingClientRect().height || 66) + 90;
      let active = null;
      for (const item of targets) {
        if (item.section.getBoundingClientRect().top <= offset) {
          active = item;
        }
      }
      if (!active && y > 180) active = targets[0];
      for (const item of targets) {
        const isOn = active === item;
        item.link.classList.toggle("is-active", isOn);
        if (isOn) item.link.setAttribute("aria-current", "location");
        else item.link.removeAttribute("aria-current");
      }
    }
  };

  const scheduleSync = () => {
    if (!rafId) rafId = requestAnimationFrame(syncScroll);
  };
  window.addEventListener("scroll", scheduleSync, { passive: true });
  window.addEventListener("resize", scheduleSync, { passive: true });
  syncScroll();
}

function initSpinningTapeReels() {
  // Spin the two tape sprockets in the masthead SVG logo whenever any audio on the page is actively playing!
  const syncPlaying = () => {
    const htmlAudioPlaying = [...document.querySelectorAll("audio")].some((a) => !a.paused && !a.ended);
    const heroPlaying = Boolean(document.querySelector(".strip.playing"));
    document.body.classList.toggle("audio-playing", htmlAudioPlaying || heroPlaying);
  };

  document.addEventListener("play", syncPlaying, true);
  document.addEventListener("pause", syncPlaying, true);
  document.addEventListener("ended", syncPlaying, true);

  const hero = document.getElementById("hero-studio");
  if (hero) {
    new MutationObserver(syncPlaying).observe(hero, {
      subtree: true,
      attributes: true,
      attributeFilter: ["class"],
    });
  }
}

function initOriginAStageDots() {
  // Add subtle live state dots to Origin A's pinned nav items so you see state changes even while scrolled elsewhere!
  const quoteLink = document.querySelector('.origin-bar nav a[href="#stage-what-i-said"]');
  const editorsLink = document.querySelector('.origin-bar nav a[href="#stage-publishers"]');
  const deliveryLink = document.querySelector('.origin-bar nav a[href="#stage-delivery"]');
  if (!quoteLink || !editorsLink || !deliveryLink) return;

  const ensureDot = (link) => {
    let dot = link.querySelector(".nav-dot");
    if (!dot) {
      dot = document.createElement("span");
      dot.className = "nav-dot";
      dot.setAttribute("aria-hidden", "true");
      link.appendChild(dot);
    }
    return dot;
  };
  const dQuote = ensureDot(quoteLink);
  const dEditors = ensureDot(editorsLink);
  const dDelivery = ensureDot(deliveryLink);

  const updateDots = () => {
    const draftCard = document.getElementById("hero-draft-card");
    const radioBadge = document.getElementById("radio-status-badge")?.textContent || "";
    const receiptPill = document.getElementById("radio-receipt-pill")?.textContent || "";
    const locked = document.getElementById("handoff-section")?.classList.contains("locked");

    dQuote.dataset.state = draftCard?.classList.contains("kept") ? "ok" : "warn";
    dEditors.dataset.state = /Ready/i.test(radioBadge) ? "ok" : "alert";
    dDelivery.dataset.state = /verified/i.test(receiptPill) ? "ok" : locked ? "warn" : "idle";
  };

  for (const id of ["hero-draft-card", "radio-status-badge", "radio-receipt-pill", "handoff-section"]) {
    const el = document.getElementById(id);
    if (el) {
      new MutationObserver(updateDots).observe(el, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true,
      });
    }
  }
  updateDots();
}

function initTactileHeroAndWaveforms() {
  // 1. Make the hero quoted words themselves directly clickable to hear original vs cut immediately!
  const masterMark = document.querySelector("#hero-master-card blockquote mark");
  const draftMark = document.querySelector("#hero-draft-card blockquote mark");
  if (masterMark) {
    masterMark.classList.add("tactile-mark");
    masterMark.title = "Click to hear the original recording with “not” intact";
    masterMark.setAttribute("role", "button");
    masterMark.tabIndex = 0;
    const playOrig = () => document.getElementById("hero-play-orig-btn")?.click();
    masterMark.addEventListener("click", playOrig);
    masterMark.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); playOrig(); }
    });
  }
  if (draftMark) {
    draftMark.classList.add("tactile-mark");
    draftMark.title = "Click to hear the proposed radio cut";
    draftMark.setAttribute("role", "button");
    draftMark.tabIndex = 0;
    const playDraft = () => document.getElementById("hero-play-draft-btn")?.click();
    draftMark.addEventListener("click", playDraft);
    draftMark.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); playDraft(); }
    });
  }

  // 2. Magnetic hover needle + crisp live timecode tooltip on hero & master waveforms!
  const attachHoverNeedle = (container, durationFn, clickAction, labelAt) => {
    if (!container) return;
    container.classList.add("has-hover-needle");
    const needle = document.createElement("div");
    needle.className = "wave-hover-needle";
    needle.setAttribute("aria-hidden", "true");
    const tip = document.createElement("span");
    tip.className = "wave-hover-tip";
    needle.appendChild(tip);
    container.appendChild(needle);

    container.addEventListener("mousemove", (e) => {
      const rect = container.getBoundingClientRect();
      if (!rect.width) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const dur = durationFn();
      const sec = ratio * dur;
      needle.style.left = `${(ratio * 100).toFixed(2)}%`;
      needle.classList.add("active");
      const extra = labelAt ? labelAt(sec) : "";
      tip.textContent = extra ? `${sec.toFixed(2)} s · ${extra}` : `${sec.toFixed(2)} s`;
      // Keep tooltip inside horizontal bounds
      tip.dataset.align = ratio < 0.14 ? "left" : ratio > 0.86 ? "right" : "center";
    });
    container.addEventListener("mouseleave", () => needle.classList.remove("active"));
    if (clickAction) {
      container.addEventListener("click", (e) => {
        const rect = container.getBoundingClientRect();
        if (!rect.width) return;
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        clickAction(ratio);
      });
    }
  };

  const origWaveBox = document.querySelector("#hero-master-card .wave");
  const draftWaveBox = document.querySelector("#hero-draft-card .wave");
  attachHoverNeedle(
    origWaveBox,
    () => 2.295,
    () => document.getElementById("hero-play-orig-btn")?.click(),
    (s) => (s >= 0.34 && s <= 0.59 ? "“not” (210 ms)" : "Original")
  );
  attachHoverNeedle(
    draftWaveBox,
    () => {
      const kept = document.getElementById("hero-draft-card")?.classList.contains("kept");
      return kept ? 4.1 : 2.295;
    },
    () => document.getElementById("hero-play-draft-btn")?.click(),
    (s) => {
      const kept = document.getElementById("hero-draft-card")?.classList.contains("kept");
      if (!kept && s >= 0.34 && s <= 0.59) return "CUT · word missing";
      return kept ? "Intact" : "Radio draft";
    }
  );

  // Master waveform hover needle (wraps cleanly inside .tape without breaking #master-waveform click/drag!)
  const masterCanvas = document.getElementById("master-waveform");
  if (masterCanvas && masterCanvas.parentElement) {
    const wrap = document.createElement("div");
    wrap.className = "master-wave-wrap";
    masterCanvas.parentElement.insertBefore(wrap, masterCanvas);
    wrap.appendChild(masterCanvas);
    attachHoverNeedle(
      wrap,
      () => {
        const audio = document.getElementById("master-audio-player");
        return Number.isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : 8.0;
      },
      null,
      (s) => {
        if (document.body.classList.contains("local-recording")) return "Drag to select";
        if (s >= 1.86 && s <= 2.07) return "“not”";
        if (s >= 1.5 && s <= 3.795) return "Sentence 1 (Keep whole)";
        if (s >= 6.5 && s <= 7.744) return "Sentence 2";
        return "Pause";
      }
    );
  }
}

function initKeyboardShortcuts() {
  const navLinks = [...document.querySelectorAll('.origin-bar nav a[href^="#"]')];
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTypingTarget(e.target)) return;

    // 1..4 jump smoothly to page sections
    if (e.key >= "1" && e.key <= "4") {
      const idx = Number(e.key) - 1;
      const link = navLinks[idx];
      if (link && link.offsetParent !== null) {
        const id = link.getAttribute("href")?.slice(1);
        const target = id ? document.getElementById(id) : null;
        if (target) {
          e.preventDefault();
          target.scrollIntoView({ behavior: prefersReduced() ? "auto" : "smooth" });
        }
      }
      return;
    }

    // H -> Hear both clips on Origin A
    if ((e.key === "h" || e.key === "H") && document.getElementById("hero-compare-btn")) {
      e.preventDefault();
      document.getElementById("hero-compare-btn").click();
      return;
    }

    // 0 -> Back to top
    if (e.key === "0") {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: prefersReduced() ? "auto" : "smooth" });
    }
  });
}

function initPulseOnStateFlip() {
  // Briefly pulse status pills with a tactile emerald/amber confirmation ring when state updates live!
  const watchIds = ["radio-status-badge", "podcast-status-badge", "radio-receipt-pill", "podcast-receipt-pill", "peer-source-pill"];
  for (const id of watchIds) {
    const el = document.getElementById(id);
    if (!el) continue;
    let last = el.textContent;
    new MutationObserver(() => {
      if (el.textContent === last) return;
      last = el.textContent;
      el.classList.remove("pill-pop");
      void el.offsetWidth;
      el.classList.add("pill-pop");
    }).observe(el, { childList: true, characterData: true, subtree: true });
  }
}

function boot() {
  initPinnedHeaderAndProgress();
  initSpinningTapeReels();
  initOriginAStageDots();
  initTactileHeroAndWaveforms();
  initKeyboardShortcuts();
  initPulseOnStateFlip();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
