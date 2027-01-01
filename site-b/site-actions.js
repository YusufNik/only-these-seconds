// SPDX-License-Identifier: Apache-2.0
// Registers Harborlight Community Radio Studio's local operations with the browser runtime.
// Wraps StudioApp.page so the Studio Assistant and the page's own controls share one
// authoritative set of rules.

import { StudioApp } from "./js/studio-page.js";

class StudioSiteActions {
  static registerActions(actions) {
    actions.register(StudioSiteActions.getCutPlanAction());
    actions.register(StudioSiteActions.getReleaseTermsAction());
    actions.register(StudioSiteActions.selectEditionDraftAction());
    actions.register(StudioSiteActions.recordStudioAcceptanceAction());
  }

  static getCutPlanAction() {
    return {
      name: "get_cut_plan",
      description: "Read Harborlight Radio's 48 kHz school vote bulletin draft that omits the word “not”, including exact sample ranges, durations, revision number, state version, and any studio compliance records. Call before answering about clips or revisions. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          edition: {
            type: "string",
            enum: ["all", "radio_bulletin"],
            description: "Which cut plan to return (default 'all').",
          },
        },
      },
      execute: (args) => StudioApp.page.getCutPlan(args?.edition || "all"),
    };
  }

  static getReleaseTermsAction() {
    return {
      name: "get_release_terms",
      description: "Read Harborlight Radio's public broadcast release terms: allowed purposes, terms version, attribution rule, expiry date, slot duration limits, accepted editions count, and current state version. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {},
      },
      execute: () => StudioApp.page.getReleaseTerms(),
    };
  }

  static selectEditionDraftAction() {
    return {
      name: "select_edition_draft",
      description: "On request, select radio_bulletin and check its 3–5 second slot. Fitting the slot alone does not clear the quotation. Returns updated state version.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["cutId"],
        properties: {
          cutId: {
            type: "string",
            enum: ["radio_bulletin"],
            description: "Cut id from website_get_cut_plan.",
          },
        },
      },
      execute: (args) => StudioApp.page.selectDraft(args.cutId),
    };
  }

  static recordStudioAcceptanceAction() {
    return {
      name: "record_studio_acceptance",
      description: "Record an irreversible studio broadcast compliance sign-off for edition harborlight-school-vote. In this turn, first call website_get_cut_plan to read the live state version and revision. The browser asks the producer to confirm before recording. Refuses a stale expectedVersion.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["editionId", "producerNote", "expectedVersion"],
        properties: {
          editionId: {
            type: "string",
            enum: ["harborlight-school-vote"],
            description: "The studio edition identifier from website_get_cut_plan.",
          },
          producerNote: {
            type: "string",
            minLength: 3,
            maxLength: 240,
            description: "Short non-sensitive broadcast compliance note from the producer.",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "Latest version from website_get_cut_plan in this turn.",
          },
        },
      },
      execute: (args) => StudioApp.page.recordCompliance(args),
    };
  }
}

export const registerActions = StudioSiteActions.registerActions;
