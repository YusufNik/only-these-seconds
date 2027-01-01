// SPDX-License-Identifier: Apache-2.0
// Boots the official Open Agentic Web browser runtime on Site A (Only These Seconds — Narrator Vault),
// installs self-hosted Agent Customs (strict mode + guard.openPartner), and wires visitor confirmation
// dialogs and consent cards.

import { VaultApp } from "./js/vault-page.js";
import { installCustomsGuard } from "./customs/guard.js";

export class AssistantMount {
  static GREETING = "I can check both editors’ plans, protect a sentence or ask Cutline to trim the pauses. You choose what to share.";

  static DIALOGS = {
    prepare_release_package: {
      title: "Seal this edition for review?",
      sentence: "We’ll verify the sound and captions against your choices. You’ll approve sending separately.",
      confirm: "Seal release package",
      decline: "Keep editing",
    },
  };

  static async start() {
    if (!document.querySelector?.("#agent-app")) return null;
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.guard = installCustomsGuard(booted.engine, {
        strict: true,
        policy: { ask: ["HOLD", "CONDITIONS"] },
        semanticJudge: false,
        locks: true,
        recalls: false,
      });
      VaultApp.page.attachCustomsGuard(AssistantMount.guard);

      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;

      const input = document.querySelector("#agent-app #ns-input");
      if (input) {
        for (const chip of document.querySelectorAll(".starters button")) {
          chip.disabled = false;
          chip.addEventListener("click", () => {
            if (input.disabled) return;
            input.value = chip.textContent.trim();
            input.dispatchEvent(new Event("input", { bubbles: true }));
            input.focus({ preventScroll: true });
            input.scrollIntoView({ block: "center" });
          });
        }
      }
      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Choose a connection in AI model settings to send a message. Editing the recording needs no key."
          : booted.engine.publisherFundedLLM
            ? "Free demo chat ready (paid for by this site via Otari). Partner permissions are checked before contact."
            : "Narrator Assistant connected. Partner permissions are checked before contact.";
      }
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The assistant couldn’t load. You can still use all the editing tools above.";
      }
      console.error("Narrator Assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    if (VaultApp.page.witness) {
      void VaultApp.page.witness.recordObservation({
        kind: "partner_consent_card",
        contacted: decision !== "decline",
        consent: decision === "decline" ? "denied" : "approved",
        contactedOrigin: info?.peerOrigin || "unknown",
        peerLabel: info?.peerLabel || "partner",
        decision,
        requestPreviewLen: (info?.requestText || "").length,
        sly_data: { allowed: [], blocked: ["private archive", "notes", "source recording"] },
      });
    }
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    title.tabIndex = -1;
    title.focus();
  }

  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      return { refusal: "Could not verify this edition. Check the current draft before sealing." };
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static reviewDetails(action, args) {
    if (action === "prepare_release_package") {
      const check = VaultApp.page.checkReleasePackage(args);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return {
        "Cleared Cuts": check.activeCuts.map((c) => `${c.title} (${c.outputDurationSec.toFixed(2)} s)`).join(", "),
        "Audio removed": `${(check.totalExcisedSamples / 48000).toFixed(2)} s`,
        "Publisher": `${check.studioOrigin} (${check.editionId} Rev ${check.studioRevision})`,
        "Public Attribution": check.attribution,
        "Stays Private on Device": "Original recording, archive ID and private notes",
        "Vault Version": String(check.expectedVersion),
      };
    }
    return {};
  }

  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);

    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);

    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const desc = document.createElement("dd");
        desc.textContent = String(value);
        list.append(term, desc);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }

    const confirmBtn = document.createElement("button");
    confirmBtn.textContent = content.confirm;
    confirmBtn.addEventListener("click", () => dialog.close("confirm"));
    const declineBtn = document.createElement("button");
    declineBtn.className = "assistant-decline";
    declineBtn.textContent = content.decline;
    declineBtn.addEventListener("click", () => dialog.close("decline"));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });
    dialog.append(exact, confirmBtn, declineBtn);
    document.body.append(dialog);
    dialog.showModal();
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.__otsCustomsReady = AssistantMount.start().then(() => AssistantMount.guard ?? null);
  await window.__otsCustomsReady;
}
