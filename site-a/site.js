// SPDX-License-Identifier: Apache-2.0
// Boots the official Open Agentic Web browser runtime on Site A (Only These Seconds — Narrator Vault),
// installs self-hosted Agent Customs (strict mode + guard.openPartner), and wires visitor confirmation
// dialogs and consent cards.

import { VaultApp } from "./js/vault-page.js";
import { installCustomsGuard } from "./customs/guard.js";

export class AssistantMount {
  static GREETING = "I can show which Harborlight Studio cuts reuse any sentence in your Mill Street 1998 interview, withdraw specific seconds across every cut, propose CRUSE repairs if the trailer becomes too short, ask Harborlight Studio on Origin B after you approve a consent card, and seal a verified release package.";

  static DIALOGS = {
    prepare_release_package: {
      title: "Seal this cleared oral-history release package?",
      sentence: "We will verify zero surviving forbidden samples and freeze these cleared WAV and WebVTT digests for Harborlight Studio. Raw master audio and private archive notes stay on this device.",
      confirm: "Seal release package",
      decline: "Keep editing",
    },
  };

  static async start() {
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

      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Narrator Assistant ready (Connect with Otari, Connect with OpenRouter, or add a BYOK key below — or use the full zero-key Narrator Vault workbench above)."
          : "Narrator Assistant connected and protected by self-hosted Agent Customs.";
      }
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The Narrator Assistant could not load. You can still use the full zero-key Narrator Vault directly.";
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
        sly_data: {
          allowed: [],
          blocked: ["archiveHandle", "narratorLegalName", "embargoRationale", "masterWavBytes"],
        },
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
      console.error("Could not prepare Narrator dialog details", error);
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
        "Cleared Cuts": check.activeCuts.map((c) => `${c.cutId} (${c.outputDurationSec.toFixed(2)}s)`).join(", "),
        "Forbidden Samples Excised": `${check.totalExcisedSamples.toLocaleString()} (0 surviving)`,
        "Studio Destination": `${check.studioOrigin} (${check.editionId} Rev ${check.studioRevision})`,
        "Public Attribution": check.attribution,
        "Stays Private on Device": "Master 48 kHz WAV, NR-4412-PRIVATE handle, embargo rationale",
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

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
