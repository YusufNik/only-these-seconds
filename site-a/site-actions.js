// SPDX-License-Identifier: Apache-2.0
import { VaultApp } from "./js/vault-page.js";
import { readPublicTerms } from "./bridge/bridge-actions.js";

const cueId = { type: "string", enum: ["cue-1", "cue-2"] };
const targetPublisher = { type: "string", enum: ["harborlight", "northquay"] };

export function registerActions(actions) {
  const page = VaultApp.page;
  function add(name, description, effect, execute, properties = {}) {
    actions.register({ name, description, effect, execute, inputSchema: {
      type: "object", additionalProperties: false, required: Object.keys(properties), properties,
    } });
  }
  add("get_vault_state", "Read the current demo version, sentence choices, sources, cut checks and delivery status. Withdrawn text and personal recordings stay private.",
    "read", async () => { await page.ensureMasterLoaded(); return page.getState(); });
  add("get_vault_public_terms", "Read the public rights vocabulary and export rules.", "read", readPublicTerms);
  add("preview_redaction", "Preview cutting a sentence from every placement without changing the draft.",
    "read", args => page.previewWithdrawal(args), { cueId });
  add("set_sentence_redaction", "Cut a sentence from all uses or restore it, only at the contributor's request.",
    "write", args => page.setSentenceWithdrawal(args), { cueId, withdrawn: { type: "boolean" } });
  add("set_sentence_protection", "Require a sentence to stay whole or be omitted. Change this only at the contributor's request.",
    "write", args => page.setSentenceProtection(args), { cueId, protected: { type: "boolean" } });
  add("check_publishers", "With browser consent, fetch both public edit plans and check each WAV and caption locally.",
    "write", () => page.checkPublishers());
  add("refresh_podcast", "With browser consent, read Northquay's first-party revision and recheck every cut locally.",
    "write", () => page.refreshPodcast());
  add("trim_pauses", "With browser consent, ask Cutline for gaps using numeric timings only. Check every gap and rebuild the radio cut locally.",
    "write", () => page.askCutline());
  actions.register({
    name: "prepare_release_package",
    description: "Seal the verified cuts for one publisher after browser confirmation. Read the current vault version first. The contributor sends separately.",
    effect: "irreversible",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["targetPublisher", "expectedVersion"],
      properties: { targetPublisher, expectedVersion: { type: "integer", minimum: 0 } },
    },
    execute: args => page.prepareReleasePackage(args),
  });
}
