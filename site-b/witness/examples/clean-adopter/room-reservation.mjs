// SPDX-License-Identifier: Apache-2.0
import { createWitness, auditMutations } from '../../oaw-write-witness.mjs';
import { createOwnerLedger } from '../../owner-adapter.mjs';

// An isolated booking desk. The demo supplies a scripted YES in place of a real visitor.
export async function runRoomReservation({ injectDropReply = true, compete = false } = {}) {
  const namespace = 'community-room/' + crypto.randomUUID();
  const options = { backend: 'memory', memoryScope: new Map() };
  const ledger = createOwnerLedger(namespace, options);
  try {
    let dispatches = 0;
    const { publicKeyJwk } = await ledger.getStats();
    const connect = () => createWitness({ namespace, ...options, publicKeyJwk,
      transport: {
        name: 'community-bookings',
        sendOnce(request) {
          dispatches++;
          return ledger.accept({ ...request, injectDropReply });
        },
        status: ledger.lookup
      }
    });
    const desk = connect();
    const booking = {
      caller: 'community.example', owner: 'rooms.example', action: 'reserve', network: 'neighbourhood',
      effect: 'write', resourceRef: 'studio-3/saturday/10', expectedVersion: 0,
      expiry: Date.now() + 60000, policyHash: 'booking-rules-v1', peerRevision: 1,
      publicArgs: { room: 'Studio 3', day: 'Saturday', hour: 10 }
    };
    const { intentId } = await desk.propose(booking);
    const yes = { confirmFn: () => true };
    let blocked = false;
    if (compete) {
      const tab = connect();
      const reused = await tab.propose(booking);
      const race = await Promise.allSettled([desk.reviewAndSend(intentId, yes), tab.reviewAndSend(reused.intentId, yes)]);
      blocked = reused.reusedLocked && reused.intentId === intentId &&
        race.filter(r => r.status === 'rejected').length === 1;
    } else await desk.reviewAndSend(intentId, yes);

    const reloaded = connect();
    const before = (await reloaded.resume()).intents[0].state;
    if (before === 'unknown') await reloaded.reconcile(intentId);
    const proof = await reloaded.exportProof(intentId);
    const verification = await reloaded.verifyProof(proof);
    const { records } = await ledger.getStats();
    return { ...auditMutations(records), dispatches, before, state: proof.state, blocked,
      verification, proof, publicKeyJwk };
  } finally {
    options.memoryScope.clear();
  }
}

if (import.meta.main || (globalThis.process?.argv?.[1] && decodeURI(import.meta.url).endsWith(
  process.argv[1].replaceAll('\\', '/')))) {
  const r = await runRoomReservation();
  console.log('Community room • ' + r.before + ' → ' + r.state + ' • ' +
    r.dispatches + ' dispatch / ' + r.saved + ' booking / ' + r.duplicates + ' duplicates');
  if (!r.ok || !r.verification.pinned || r.dispatches !== 1 || r.saved !== 1) process.exitCode = 1;
}
