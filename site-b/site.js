// SPDX-License-Identifier: Apache-2.0
// Boots the official Open Agentic Web browser runtime on Site B (Harborlight Studio)
// with self-hosted Agent Customs guard and visitor-owned confirmation dialogs.

import { StudioApp } from "./js/studio-page.js";
import { installCustomsGuard } from "./customs/guard.js";

export class StudioAssistantMount {
  static GREETING = "I can show Harborlight Studio's exact 48 kHz clip placements and release terms for the Mill Street 1998 documentary and trailer, check broadcast slot rules, and record studio compliance sign-off after you confirm.";

  static DIALOGS = {
    record_studio_acceptance: {
      title: "Record studio broadcast compliance sign-off?",
      sentence: "Harborlight Studio will record this compliance sign-off in its local studio log for the edition below.",
      confirm: "Record compliance sign-off",
      decline: "Don't record",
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
      StudioAssistantMount.engine = booted.engine;
      StudioAssistantMount.guard = installCustomsGuard(booted.engine, {
        strict: true,
        semanticJudge: false,
        locks: true,
        recalls: false,
      });
      StudioAssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = StudioAssistantMount.review;
      StudioAssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = StudioAssistantMount.consent;

      const needsKey = StudioAssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Studio Assistant ready (BYOK: add an Otari or OpenRouter key in AI model settings below, or use the zero-key Studio Desk controls above)."
          : "Studio Assistant connected and protected by self-hosted Agent Customs.";
      }
      if (!needsKey) {
        StudioAssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The Studio Assistant could not load. You can still use the Studio Cut Desk directly.";
      }
      console.error("Studio Assistant startup failed", error);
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
      first.textContent = StudioAssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(StudioAssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${StudioAssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(StudioAssistantMount.DIALOGS, items[0].action)) {
      const content = StudioAssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(StudioAssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await StudioAssistantMount.defaultReview(items);
    }
    StudioAssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = StudioAssistantMount.defaultConsent(info);
    StudioAssistantMount.focusConsentCard();
    const decision = await answer;
    StudioAssistantMount.keepFocusInChat();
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
      details = StudioAssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not prepare Studio dialog details", error);
    }
    return {
      ...StudioAssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static reviewDetails(action, args) {
    if (action === "record_studio_acceptance") {
      const check = StudioApp.page.checkCompliance(args);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return {
        Edition: check.editionId,
        "Cut Revision": `Revision ${check.revision} (${check.termsVersion})`,
        "Producer Note": check.producerNote,
        "State Version": String(check.expectedVersion),
        Destination: new URL(document.URL).origin,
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
  await StudioAssistantMount.start();
}
