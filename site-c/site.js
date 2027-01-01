// SPDX-License-Identifier: Apache-2.0
// Boots the official Open Agentic Web browser runtime on Site C (Northquay Podcast Syndicate)
// with self-hosted Agent Customs guard and visitor-owned confirmation dialogs.

import { SyndicateApp } from "./js/syndicate-page.js";
import { installCustomsGuard } from "./customs/guard.js";

export class SyndicateAssistantMount {
  static GREETING = "Ask me which sentences Northquay uses, how long each cut runs or which repairs we accept. I’ll ask before recording a clearance.";

  static DIALOGS = {
    record_syndicate_clearance: {
      title: "Record this clearance?",
      sentence: "Northquay will add your note to this session’s clearance log. It covers the live revision only.",
      confirm: "Record clearance",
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
      SyndicateAssistantMount.engine = booted.engine;
      SyndicateAssistantMount.guard = installCustomsGuard(booted.engine, {
        strict: true,
        semanticJudge: false,
        locks: true,
        recalls: false,
      });
      SyndicateAssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = SyndicateAssistantMount.review;
      SyndicateAssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = SyndicateAssistantMount.consent;

      const needsKey = SyndicateAssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Choose a connection in AI model settings to send a message. The rest of this page works without a key."
          : "The assistant is connected. Agent Customs checks its actions.";
      }
      if (!needsKey) {
        SyndicateAssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The assistant could not load. The rest of this page still works.";
      }
      console.error("Assistant startup failed", error);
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
      first.textContent = SyndicateAssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(SyndicateAssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${SyndicateAssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(SyndicateAssistantMount.DIALOGS, items[0].action)) {
      const content = SyndicateAssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(SyndicateAssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await SyndicateAssistantMount.defaultReview(items);
    }
    SyndicateAssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = SyndicateAssistantMount.defaultConsent(info);
    SyndicateAssistantMount.focusConsentCard();
    const decision = await answer;
    SyndicateAssistantMount.keepFocusInChat();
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
      details = SyndicateAssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not prepare dialog details", error);
    }
    return {
      ...SyndicateAssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  static reviewDetails(action, args) {
    if (action === "record_syndicate_clearance") {
      const check = SyndicateApp.page.checkClearance(args);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return {
        Edition: check.editionId,
        Revision: `Revision ${check.revision} (${check.termsVersion})`,
        "Editor’s note": check.editorNote,
        "State version": String(check.expectedVersion),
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
  await SyndicateAssistantMount.start();
}
