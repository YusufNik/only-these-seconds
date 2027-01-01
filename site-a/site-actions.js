// SPDX-License-Identifier: Apache-2.0
// Registers Only These Seconds (Narrator Vault) local site actions with the browser runtime.
// Wraps VaultApp.page so the 2-agent assistant and the page's controls share one set of rules.

import { VaultApp } from "./js/vault-page.js";

class VaultSiteActions {
  static registerActions(actions) {
    actions.register(VaultSiteActions.getVaultStateAction());
    actions.register(VaultSiteActions.previewRedactionAction());
    actions.register(VaultSiteActions.setSentenceRedactionAction());
    actions.register(VaultSiteActions.applyCutRepairAction());
    actions.register(VaultSiteActions.prepareReleasePackageAction());
    actions.register(VaultSiteActions.getVaultPublicTermsAction());
  }

  static getVaultStateAction() {
    return {
      name: "get_vault_state",
      description: "Read the interview cues (id, timestamps, public text, sensitivity tag, withdrawn status), current producer cut plans and source (cached or live from Harborlight Studio), exact excised sample totals, broadcast duration shortfalls, valid repair options, sealed release status, partner link href, and current state version. Omits private archive handle and embargo rationale. Call before answering about cuts, sentences, or version.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: async () => {
        await VaultApp.page.ensureMasterLoaded();
        return VaultApp.page.getState();
      },
    };
  }

  static previewRedactionAction() {
    return {
      name: "preview_redaction",
      description: "Dry-run withdrawing a cue (such as cue-3) for specific purposes without changing page state. Returns exact excised samples per cut, new durations, duration shortfalls, and valid repair choices. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["cueId", "purposes"],
        properties: {
          cueId: {
            type: "string",
            enum: ["cue-1", "cue-2", "cue-3", "cue-4", "cue-5"],
            description: "Cue id from website_get_vault_state (e.g. cue-3).",
          },
          purposes: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            description: "Purposes from which to withdraw this cue.",
            items: {
              type: "string",
              enum: ["radio_documentary", "promo_teaser", "archive_reading_room"],
            },
          },
        },
      },
      execute: (args) => VaultApp.page.previewWithdrawal(args),
    };
  }

  static setSentenceRedactionAction() {
    return {
      name: "set_sentence_redaction",
      description: "Call only when the visitor asks to withdraw or restore a sentence. Updates the redaction matrix for one cue, rebuilds clean 48 kHz PCM WAVs and WebVTT captions across all cuts, updates the visible waveforms/players, and returns the new state version and any trailer duration shortfall.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["cueId", "withdrawn"],
        properties: {
          cueId: {
            type: "string",
            enum: ["cue-1", "cue-2", "cue-3", "cue-4", "cue-5"],
            description: "Cue id from website_get_vault_state.",
          },
          withdrawn: {
            type: "boolean",
            description: "True to withdraw/excise this sentence; false to restore it.",
          },
          purposes: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            description: "Purposes from which to withdraw the cue (defaults to ['radio_documentary', 'promo_teaser']).",
            items: {
              type: "string",
              enum: ["radio_documentary", "promo_teaser", "archive_reading_room"],
            },
          },
        },
      },
      execute: (args) => VaultApp.page.setSentenceWithdrawal(args),
    };
  }

  static applyCutRepairAction() {
    return {
      name: "apply_cut_repair",
      description: "Call only when the visitor asks to apply a repair option to the shortened promo trailer (insert_opening, insert_bridge, hold_teaser, or none). Rebuilds the cleared WAVs/VTTs and returns the updated durations and state version.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["repairId"],
        properties: {
          repairId: {
            type: "string",
            enum: ["none", "insert_opening", "insert_bridge", "hold_teaser"],
            description: "Repair option id from website_get_vault_state.",
          },
        },
      },
      execute: (args) => VaultApp.page.applyRepair(args.repairId),
    };
  }

  static prepareReleasePackageAction() {
    return {
      name: "prepare_release_package",
      description: "Prepare and seal the irreversible narrator release package containing only cleared WAV/VTT digests and approved purpose grants for Harborlight Studio. In this turn, first call website_get_vault_state to get the current version. The browser asks the narrator to confirm before sealing. Refuses stale expectedVersion or unresolved duration shortfalls unless releaseScope is documentary_only.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["expectedVersion", "releaseScope"],
        properties: {
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "Latest state version from website_get_vault_state in this turn.",
          },
          releaseScope: {
            type: "string",
            enum: ["all_compliant_cuts", "documentary_only"],
            description: "Whether to seal all compliant cuts or only the radio_feature documentary.",
          },
          attribution: {
            type: "string",
            maxLength: 120,
            description: "Optional public attribution line (never private legal identity).",
          },
        },
      },
      execute: (args) => VaultApp.page.prepareReleasePackage(args),
    };
  }

  static getVaultPublicTermsAction() {
    return {
      name: "get_vault_public_terms",
      description: "Read this vault's public oral-history rights vocabulary, 48 kHz PCM redaction invariants, and supported purposes. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: () => VaultApp.page.getPublicTerms(),
    };
  }
}

export const registerActions = VaultSiteActions.registerActions;
