// SPDX-License-Identifier: Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  canonicalJson, parseStrictJson, sha256Hex, domainHash, redactSecrets, boundedPublicFetch,
  createWitness, createWitnessStore, verifyProof, tamperOneByte, runFaultDeck, guardConsent, guardNetwork,
  guardStep, auditMutations
} from '../oaw-write-witness.mjs';
import { createOwnerLedger, verifyOwnerSignature, LostAcknowledgementError } from '../owner-adapter.mjs';
import { runRoomReservation } from '../examples/clean-adopter/room-reservation.mjs';
import { runUnsafeAdopter } from '../examples/broken-control/unsafe-adopter.mjs';

const id = () => crypto.randomUUID();
const H = tuple => createHash('sha256').update(canonicalJson(tuple)).digest('hex');
const spec = overrides => ({
  caller: 'https://a.example', owner: 'https://b.example', network: 'review', action: 'save',
  actionFamily: 'edition', effect: 'write', resourceRef: 'interview/17', expectedVersion: 0,
  expiry: Date.now() + 60000, policyHash: 'p1', peerRevision: 1, publicArgs: { keep: [[5, 12], [18, 21]] },
  ...overrides
});
const yes = { confirmFn: () => true };
function request(overrides = {}) {
  const payload = { room: 'Studio 3' };
  return { intentId: id(), idempotencyKey: id(), resource: 'saturday', payload,
    payloadDigest: H(['args/v1', payload]), expectedVersion: 0, ...overrides };
}
async function setup({ drop = false, config = {}, send, status } = {}) {
  const namespace = id(), ledger = createOwnerLedger(namespace, { backend: 'memory' });
  const { publicKeyJwk } = await ledger.getStats();
  const calls = { writes: 0, reads: 0 };
  const transport = {
    name: 'local',
    async sendOnce(r) {
      calls.writes++;
      return send ? send(r, ledger) : ledger.accept({ ...r, injectDropReply: drop });
    },
    async status(r) {
      calls.reads++;
      return status ? status(r, ledger) : ledger.lookup(r);
    }
  };
  const connect = () => createWitness({ namespace, publicKeyJwk, transport, ...config });
  return { ledger, calls, connect, w: connect(), publicKeyJwk, namespace };
}

test('canonical JSON sorts recursively in UTF-16 order and normalizes JSON numbers', () => {
  assert.equal(canonicalJson({ '\uE000': 0, '😀': [-0, 1e-7], a: { z: true, b: null } }),
    '{"a":{"b":null,"z":true},"😀":[0,1e-7],"":0}');
  assert.equal(canonicalJson({ 9: 'nine', 10: 'ten' }), '{"10":"ten","9":"nine"}');
  const shared = { arg: 'é\n"' };
  assert.equal(canonicalJson([shared, shared]), JSON.stringify([shared, shared]));
  assert.deepEqual(parseStrictJson(' [ {"a":1}, {"a":"} \\"k\\": 3", "b":{"a":false}} ] '),
    [{ a: 1 }, { a: '} "k": 3', b: { a: false } }]);
});
test('strict parser rejects duplicate names, escaped equivalents, pollution and invalid scalars', () => {
  for (const value of [
    '{"x":1,"x":2}', '[{"z":{"x":0,"\\u0078":1}}]', '{"\\n":0,"\\u000a":2}',
    '{"__proto__":{"polluted":1}}', '{"x":{"\\u0063onstructor":2}}', '{"prototype":3}',
    '{"\\ud800":1}', '"\\udfff"', '1e9999', 'false true', '[1,]', '{"x":'
  ]) assert.throws(() => parseStrictJson(value), value);
  assert.equal({}.polluted, undefined);
});
test('non-JSON objects, getters, cycles, holes, nonfinite values and surrogates fail closed', () => {
  const cycle = {}; cycle.self = cycle;
  let called = false;
  for (const v of [NaN, Infinity, -Infinity, undefined, 1n, () => {}, Symbol(), new Map(), new Date(),
    [1, , 2], { key: undefined }, { get key() { called = true; } }, cycle, { ['__proto__']: 0 },
    { constructor: 1 }, { prototype: 0 }, '\uD800', 'x\uDFFF', { ['\uD800']: 1 }]) {
    assert.throws(() => canonicalJson(v));
  }
  assert.equal(called, false);
});
test('SHA-256 text and byte vectors and canonical tuple hash', async () => {
  assert.equal(await sha256Hex(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  for (const x of ['abc', new Uint8Array([97, 98, 99])])
    assert.equal(await sha256Hex(x), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await domainHash('args/v1', [{ b: 1, a: 2 }]), H(['args/v1', { a: 2, b: 1 }]));
  assert.notEqual(await domainHash('a', ['x']), await domainHash('b', ['x']));
});
test('provider keys are absent from persisted observations and public proofs reject secrets', async () => {
  const tokens = ['sk-secret', 'otk_prv', 'sk-or-v1-abc', 'AIza123abc', 'gho_aa', 'hf_bb', 'gsk_cc', 'Bearer XYZ.12/34=='];
  const clean = redactSecrets(tokens.join(' '));
  for (const token of tokens) assert.ok(!clean.includes(token));
  const { w, connect } = await setup();
  await w.recordObservation({ type: 'consent', router: 'local', nested: { apiKey: 'unprefixed', details: tokens } });
  const reloaded = await connect().resume();
  const dump = JSON.stringify(reloaded);
  for (const token of [...tokens, 'unprefixed']) assert.ok(!dump.includes(token));
  assert.ok(dump.includes('[REDACTED]'));
  await assert.rejects(w.propose(spec({ publicArgs: { note: tokens[2] } })), { code: 'ERR_SECRET_IN_PUBLIC_DATA' });
  await assert.rejects(w.propose(spec({ publicArgs: { idempotencyKey: 'raw' } })));
});

test('attachment write failure rolls back receipt, counters, version and media together', async () => {
  const memoryScope = new Map();
  const ledger = createOwnerLedger(id(), { backend: 'memory', memoryScope });
  const input = request({ injectDropReply: true, attachment: {
    // The storage clone of the final put fails after the other writes were queued.
    get cuts() { throw new DOMException('Full disk', 'QuotaExceededError'); }
  } });
  await assert.rejects(ledger.accept(input), { name: 'QuotaExceededError' });
  assert.equal((await ledger.lookup(input)).found, false);
  const stats = await ledger.getStats();
  assert.equal(stats.mutationCount, 0);
  assert.deepEqual(stats.versions, {});
  assert.deepEqual(stats.records, []);
  assert.equal(memoryScope.values().next().value.get('attempts').size, 0);
});

test('lost acknowledgement commits media once and replay never replaces it or echoes bytes', async () => {
  const ns = id();
  const attachment = { cuts: [{ wavBytes: new Uint8Array([1, 2, 3]), vttText: 'WEBVTT' }] };
  const input = request({ attachment, injectDropReply: true });
  await assert.rejects(createOwnerLedger(ns).accept(input), LostAcknowledgementError);
  const reopened = createOwnerLedger(ns);
  const replay = await reopened.accept({ ...input, attachment: { cuts: [] } });
  assert.equal(replay.replayed, true);
  assert.equal(replay.record.attachment, undefined);
  assert.equal(await verifyOwnerSignature((await reopened.lookup(input)).receipt), true);
  const stats = await reopened.getStats();
  assert.equal(stats.mutationCount, 1);
  assert.deepEqual(stats.records[0].attachment, attachment);
});

test('owner signing identity persists, cannot be substituted and binds every field', async () => {
  const ns = id(), a = createOwnerLedger(ns), b = createOwnerLedger(ns);
  const [s1, s2] = await Promise.all([a.getStats(), b.getStats()]);
  assert.deepEqual(s1, s2);
  assert.equal(s1.publicKeyJwk.d, undefined);
  const input = request(), result = await a.accept(input);
  assert.equal(result.status, 'committed');
  assert.equal(result.replayed, false);
  const lookup = await b.lookup(input);
  assert.equal(lookup.found, true);
  assert.deepEqual(lookup.receipt, result.receipt);
  assert.ok(await verifyOwnerSignature(lookup.receipt, s1.publicKeyJwk));
  assert.equal(await verifyOwnerSignature(lookup.receipt, (await createOwnerLedger(id()).getStats()).publicKeyJwk), false);
  for (const field of ['intentId', 'payloadDigest', 'signature', 'mutationCount', 'resultVersion', 'committedAt', 'keyThumbprint'])
    assert.equal(await verifyOwnerSignature({ ...lookup.receipt, [field]: 'altered' }), false);
  assert.deepEqual(await b.lookup({ ...input, intentId: id() }), { found: false, status: 'not_found' });
  lookup.record.payload.room = 'altered';
  assert.deepEqual((await a.getStats()).records[0].payload, input.payload);
});
test('concurrent same-key owner replay mutates once, conflicting digest and stale versions refuse', async () => {
  const namespace = id(), a = createOwnerLedger(namespace), b = createOwnerLedger(namespace);
  const input = request();
  const replies = await Promise.all([a.accept(input), b.accept(input), a.accept(input)]);
  assert.equal(replies.filter(r => r.replayed).length, 2);
  assert.ok(replies.every(r => r.receipt.signature === replies[0].receipt.signature));
  assert.equal((await b.accept({ ...input, payloadDigest: 'other' })).code, 'IDEMPOTENCY_CONFLICT');
  assert.equal((await a.accept(request({ payload: { room: 'wrong' } }))).code, 'PAYLOAD_MISMATCH');
  const stale = await a.accept(request());
  assert.equal(stale.code, 'STALE_VERSION');
  assert.equal(stale.currentVersion, 1);
  assert.equal(stale.receipt.mutated, false);
  assert.ok(await verifyOwnerSignature(stale.receipt));
  const next = await b.accept(request({ expectedVersion: 1 }));
  assert.equal(next.receipt.resultVersion, 2);
  const stats = await a.getStats();
  assert.equal(stats.mutationCount, 2);
  assert.deepEqual(stats.versions, { saturday: 2 });
  assert.equal(stats.records.length, 2);
});
test('owner serializes competing keys with one version winner and independent resources', async () => {
  const ns = id(), ledgers = [createOwnerLedger(ns), createOwnerLedger(ns)];
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    ledgers[i % 2].accept(request({ resource: 'room' + Math.floor(i / 2) }))));
  assert.equal(results.filter(r => r.status === 'committed').length, 4);
  assert.equal(results.filter(r => r.code === 'STALE_VERSION').length, 4);
  const stats = await ledgers[0].getStats();
  assert.deepEqual(stats.records.map(r => r.mutationCount), [1, 2, 3, 4]);
});
test('fencing permanently closes an attempt and cannot undo a committed write', async () => {
  const ledger = createOwnerLedger(id()), r = request();
  const closed = await ledger.closeAttempt({ ...r, reason: 'Owner declined' });
  assert.equal(closed.code, 'ATTEMPT_FENCED');
  assert.equal((await ledger.accept(r)).code, 'ATTEMPT_FENCED');
  assert.equal((await ledger.lookup(r)).status, 'refused');
  assert.ok(await verifyOwnerSignature(closed.receipt));
  assert.equal((await ledger.getStats()).mutationCount, 0);
  const other = request();
  await ledger.accept(other);
  assert.equal((await ledger.closeAttempt(other)).status, 'committed');
  assert.equal((await ledger.getStats()).mutationCount, 1);
});
test('loss injection throws only after durable owner commit', async () => {
  const namespace = id(), r = request({ injectDropReply: true });
  await assert.rejects(createOwnerLedger(namespace).accept(r),
    e => e instanceof LostAcknowledgementError && e.code === 'LOST_ACK_AFTER_COMMIT');
  const reopened = createOwnerLedger(namespace);
  assert.equal((await reopened.lookup(r)).status, 'committed');
  assert.equal((await reopened.accept(r)).replayed, true);
  assert.equal((await reopened.getStats()).mutationCount, 1);
});

test('every hash tuple, display commitment and event index match an independent digest', async () => {
  let captured, displayed;
  const { w, publicKeyJwk } = await setup({ send(r, owner) { captured = r; return owner.accept(r); } });
  const p = await w.propose(spec());
  const out = await w.reviewAndSend(p.intentId, { role: 'producer', confirmFn(review) { displayed = review; return true; } });
  assert.equal(out.state, 'committed');
  assert.deepEqual(w.getSnapshot().locks, []);
  const proof = await w.exportProof(p.intentId);
  assert.deepEqual(proof.proposal, displayed);
  assert.ok(!JSON.stringify(proof).includes(captured.idempotencyKey));
  const [pre, c, d, o] = proof.events;
  const A = H(['args/v1', p.publicArgs]);
  assert.equal(p.argsHash, A);
  assert.equal(p.keyCommitment, H(['idem/v1', captured.idempotencyKey]));
  const P = H(['proposal/v1', p.intentId, p.keyCommitment, p.caller, p.owner, p.network, p.action,
    p.effect, p.resourceRef, p.expectedVersion, p.expiry, p.policyHash, p.peerRevision, A]);
  assert.equal(pre.digest, P);
  assert.equal(c.data.displayedFieldsHash, H(['display/v1', displayed]));
  const C = H(['confirm/v1', P, c.data.displayedFieldsHash, 'approve', 'producer', c.data.reviewNonce, c.data.time]);
  assert.equal(c.digest, C);
  const D = H(['dispatch/v1', P, C, A, captured.requestId, 'local', d.data.time]);
  assert.equal(d.digest, D);
  assert.equal(o.digest, H(['outcome/v1', D, 'committed', H(['owner-evidence/v1', o.data.ownerEvidence]), 1, o.data.time]));
  let head = '0'.repeat(64);
  proof.events.forEach((e, i) => {
    head = H(['event/v1', p.intentId, i + 1, head, e.type, e.digest]);
    assert.equal(e.head, head);
  });
  assert.equal(out.head, head);
  assert.ok((await verifyProof(JSON.stringify(proof), { trustedHead: head, publicKeyJwk })).pinned);
  assert.equal((await verifyProof(proof, { trustedHead: '0'.repeat(64) })).ok, false);
  assert.equal((await verifyProof(proof, { publicKeyJwk: (await createOwnerLedger(id()).getStats()).publicKeyJwk })).ok, false);
});
test('one-byte and structural tampering, duplicate terminal outcomes and malformed proofs fail', async () => {
  const { proof } = await runRoomReservation();
  const altered = tamperOneByte(proof);
  const bytes = Buffer.from(JSON.stringify(proof)), changed = Buffer.from(JSON.stringify(altered));
  assert.equal(bytes.length, changed.length);
  assert.equal(bytes.filter((b, i) => b !== changed[i]).length, 1);
  assert.equal((await verifyProof(altered)).ok, false);
  for (const change of [
    p => { p.proposal.action = 'replace'; }, p => { p.state = 'unknown'; },
    p => { p.events[2].data.actualArgsHash = 'f'.repeat(64); }, p => { p.events[1].data.decision = 'decline'; },
    p => { p.events.at(-1).data.ownerEvidence.signature = 'invalid'; }, p => { p.events[0].extra = 1; },
    p => { p.events.splice(2, 1); }, p => { p.events.push(p.events.at(-1)); },
    p => { p.events[2].data.time = p.proposal.expiry; }, p => { p.events[3].data.ownerEvidence = {}; }
  ]) {
    const copy = structuredClone(proof);
    change(copy);
    assert.equal((await verifyProof(copy)).ok, false);
  }
  assert.equal((await verifyProof('{"head":"x","head":"x"}')).ok, false);
  assert.equal((await verifyProof(null)).ok, false);
});
test('even recomputed chains reject mismatched arguments and a second terminal event', async () => {
  const { proof } = await runRoomReservation({ injectDropReply: false });
  const copy = structuredClone(proof);
  const [, c, d, o] = copy.events;
  const a = d.data.actualArgsHash = '0'.repeat(64);
  d.digest = H(['dispatch/v1', copy.proposal.proposalHash, c.digest, a, d.data.requestId, d.data.transport, d.data.time]);
  d.head = o.prevHead = H(['event/v1', copy.chainId, 3, c.head, d.type, d.digest]);
  o.digest = H(['outcome/v1', d.digest, o.type, o.data.ownerEvidenceHash, o.data.resultVersion, o.data.time]);
  copy.head = o.head = H(['event/v1', copy.chainId, 4, d.head, o.type, o.digest]);
  assert.equal((await verifyProof(copy)).code, 'ERR_INVALID_DISPATCH');
  const last = proof.events.at(-1);
  const head = H(['event/v1', proof.chainId, 5, last.head, last.type, last.digest]);
  proof.events.push({ ...last, index: 5, prevHead: last.head, head });
  proof.head = head;
  assert.equal((await verifyProof(proof)).ok, false);
});
test('write and irreversible both require explicit true over an immutable proposal', async () => {
  for (const effect of ['write', 'irreversible']) {
    const { w, calls } = await setup();
    const input = spec({ effect });
    const p = await w.propose(input);
    input.publicArgs.keep[0][0] = 99;
    await assert.rejects(w.reviewAndSend(p.intentId), { code: 'ERR_CONFIRMATION_REQUIRED' });
    const r = await w.reviewAndSend(p.intentId, { confirmFn(review) {
      assert.equal(review.effect, effect);
      assert.equal(review.publicArgs.keep[0][0], 5);
      assert.throws(() => { review.publicArgs.keep[0][0] = 23; });
      assert.ok(!('idempotencyKey' in review));
      return 'yes';
    } });
    assert.equal(r.state, 'cancelled');
    assert.equal(calls.writes, 0);
    assert.equal(w.getSnapshot().locks.length, 0);
    assert.ok((await w.verifyProof(await w.exportProof(p.intentId))).ok);
    const next = await w.propose(spec({ effect }));
    assert.equal((await w.reviewAndSend(next.intentId, yes)).state, 'committed');
  }
});
test('policy preparation, field validation, expiry during consent and mismatched transport arguments', async () => {
  let time = 10;
  const { w, calls } = await setup({ config: {
    now: () => time, policy: { prepare: s => spec({ expiry: 20, ...s }) }
  } });
  for (const invalid of [{ network: '' }, { caller: '' }, { effect: 'read' }, { expectedVersion: -1 }, { publicArgs: null }])
    await assert.rejects(w.propose(invalid), { code: 'ERR_INVALID_PROPOSAL' });
  const { intentId } = await w.propose({ action: 'policy' });
  await assert.rejects(w.reviewAndSend(intentId, { confirmFn() { time = 20; return true; } }), { code: 'ERR_INTENT_EXPIRED' });
  assert.equal(calls.writes, 0);
  assert.equal(w.getSnapshot().locks.length, 0);
  assert.ok((await verifyProof(await w.exportProof(intentId))).ok);
  await assert.rejects(w.propose({}), { code: 'ERR_INTENT_EXPIRED' });
  let sent = false;
  const bad = createWitness({ namespace: id(), transport: { prepareArgs: () => ({}), sendOnce() { sent = true; } } });
  const p = await bad.propose(spec());
  await assert.rejects(bad.reviewAndSend(p.intentId, yes), { code: 'ERR_ARGS_MISMATCH' });
  assert.equal(sent, false);
});
test('lost reply survives reload, same-scope proposals reuse lock, status unlocks exactly once', async () => {
  const { w, connect, calls, ledger } = await setup({ drop: true });
  const { intentId } = await w.propose(spec());
  assert.equal((await w.reviewAndSend(intentId, yes)).state, 'unknown');
  const fresh = connect();
  const snapshot = await fresh.resume();
  assert.deepEqual(snapshot.locks, [intentId]);
  const reused = await fresh.propose(spec({ action: 'revise', publicArgs: { new: true } }));
  assert.equal(reused.intentId, intentId);
  assert.equal(reused.reusedLocked, true);
  await assert.rejects(fresh.reviewAndSend(intentId, yes), { code: 'ERR_INTENT_LOCKED_UNKNOWN' });
  assert.deepEqual(calls, { writes: 1, reads: 0 });
  assert.equal((await fresh.reconcile(intentId)).state, 'committed');
  assert.equal((await fresh.reconcile(intentId)).state, 'committed');
  assert.deepEqual(calls, { writes: 1, reads: 1 });
  assert.equal((await ledger.getStats()).mutationCount, 1);
  assert.equal(fresh.getSnapshot().locks.length, 0);
  assert.equal((await fresh.propose(spec({ expectedVersion: 1 }))).reusedLocked, false);
  assert.ok((await fresh.verifyProof(await fresh.exportProof(intentId))).pinned);
});
test('dispatch is durable before transport, crash recovery never resends, late reply cannot append twice', async () => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const { w, connect, calls } = await setup({ async send(r, owner) {
    const result = await owner.accept(r);
    started.resolve();
    await release.promise;
    return result;
  } });
  const { intentId } = await w.propose(spec());
  const pending = w.reviewAndSend(intentId, yes);
  await started.promise;
  const fresh = connect();
  const before = await fresh.exportProof(intentId);
  assert.equal(before.state, 'dispatching');
  assert.ok((await verifyProof(before)).ok);
  assert.equal((await fresh.resume()).intents[0].state, 'unknown');
  await Promise.all([fresh.reconcile(intentId), w.reconcile(intentId)]);
  release.resolve();
  assert.equal((await pending).state, 'committed');
  assert.equal(calls.writes, 1);
  const final = await w.exportProof(intentId);
  assert.equal(final.events.filter(e => e.type === 'committed').length, 1);
  assert.ok((await verifyProof(final)).ok);
});
test('competing proposals and reviews share an atomic scope but distinct resources proceed', async () => {
  const { w, connect, calls } = await setup();
  const other = connect();
  const proposals = await Promise.all([w.propose(spec()), other.propose(spec())]);
  assert.equal(proposals.filter(r => r.reusedLocked).length, 1);
  const intentId = proposals[0].intentId;
  assert.equal(intentId, proposals[1].intentId);
  for (const field of ['caller', 'owner', 'resourceRef', 'actionFamily'])
    assert.equal((await other.propose(spec({ [field]: 'elsewhere' }))).reusedLocked, false);
  const both = await Promise.allSettled([w.reviewAndSend(intentId, yes), other.reviewAndSend(intentId, yes)]);
  assert.equal(both.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(calls.writes, 1);
});

test('read-only 404, empty, timeout, malformed and unsigned responses never unlock', async () => {
  let response;
  const { w, calls } = await setup({
    config: { timeoutMs: 30 },
    send: async () => { throw new Error('connection lost'); },
    status: () => response
  });
  const { intentId } = await w.propose(spec());
  await w.reviewAndSend(intentId, yes);
  const before = await w.exportProof(intentId);
  for (response of [undefined, null, {}, { status: 404 }, { found: false, status: 'not_found' },
    { status: 'committed', receipt: {} }, { status: 'refused', code: 'UNVERIFIED' },
    { status: 'committed', receipt: { signature: 'junk' } }, new Promise(() => {})]) {
    assert.equal((await w.reconcile(intentId)).state, 'unknown');
    assert.deepEqual(await w.exportProof(intentId), before);
  }
  assert.equal(calls.writes, 1);
  assert.deepEqual(w.getSnapshot().locks, [intentId]);
});
test('write timeout aborts the transport even when it ignores cancellation', async () => {
  let signal;
  const { w } = await setup({ config: { timeoutMs: 25 }, send(r) { signal = r.signal; return new Promise(() => {}); } });
  const { intentId } = await w.propose(spec());
  assert.equal((await w.reviewAndSend(intentId, yes)).state, 'unknown');
  assert.equal(signal.aborted, true);
  await assert.rejects(w.reviewAndSend(intentId, yes), { code: 'ERR_INTENT_LOCKED_UNKNOWN' });
});
test('owner verifier must authenticate the specific proposal, refusal must prove zero mutation', async () => {
  let seen;
  const { w } = await setup({
    config: {
      publicKeyJwk: undefined,
      async ownerVerifier(raw, p) {
        seen = p;
        return { verified: await verifyOwnerSignature(raw.receipt), state: raw.status, receipt: raw.receipt };
      }
    }, send: (r, owner) => owner.accept({ ...r, intentId: id() })
  });
  const p = await w.propose(spec());
  assert.equal((await w.reviewAndSend(p.intentId, yes)).state, 'unknown');
  assert.equal(seen.intentId, p.intentId);
  const custom = await setup({ config: {
    publicKeyJwk: undefined, ownerVerifier: () => ({ verified: true, state: 'refused', evidence: { mutated: true } })
  }, send: () => ({ status: 'refused' }) });
  assert.equal((await custom.w.reviewAndSend((await custom.w.propose(spec())).intentId, yes)).state, 'unknown');
});
test('custom verifier can approve opaque receipts, no implicit trust without a verifier or key pin', async () => {
  const { w } = await setup({ config: { publicKeyJwk: undefined } });
  assert.equal((await w.reviewAndSend((await w.propose(spec())).intentId, yes)).state, 'unknown');
  const custom = await setup({
    config: { publicKeyJwk: undefined, ownerVerifier: raw => ({
      verified: raw.approved === true, state: 'committed', evidence: { reference: 372 }, resultVersion: 'v3'
    }) }, send: () => ({ approved: true })
  });
  const p = await custom.w.propose(spec());
  assert.equal((await custom.w.reviewAndSend(p.intentId, yes)).state, 'committed');
  const proof = await custom.w.exportProof(p.intentId);
  const result = await verifyProof(proof);
  assert.equal(result.ok, true);
  assert.equal(result.ownerVerified, false);
  assert.equal((await verifyProof(proof, { publicKeyJwk: custom.publicKeyJwk })).ok, false);
});
test('signed stale version or an explicit fence proves refusal, even after a dropped refusal', async () => {
  for (const fence of [true, false]) {
    const { w, ledger } = await setup({ send: async (r, owner) => {
      if (!fence) return owner.accept(r);
      await owner.closeAttempt(r);
      throw new Error('lost');
    } });
    const { intentId } = await w.propose(spec({ expectedVersion: 3 }));
    const r = await w.reviewAndSend(intentId, yes);
    if (fence) assert.equal(r.state, 'unknown');
    assert.equal((await w.reconcile(intentId)).state, 'refused');
    assert.equal((await ledger.getStats()).mutationCount, 0);
    assert.equal(w.getSnapshot().locks.length, 0);
    assert.ok((await w.verifyProof(await w.exportProof(intentId))).pinned);
  }
});
test('shared memory storage clones values and rolls back on exceptions', async () => {
  const namespace = id();
  const a = createWitnessStore(namespace), b = createWitnessStore(namespace, { backend: 'memory' });
  assert.equal(a.backend, 'memory');
  await a.run([], (_, tx) => tx.put('meta', 'test', { value: 1 }));
  const [copy] = await b.run([['meta', 'test']]);
  copy.value++;
  b.dispose();
  assert.deepEqual(await createWitnessStore(namespace).run([['meta', 'test']]), [{ value: 1 }]);
  await assert.rejects(b.run([], (_, tx) => { tx.put('meta', 'test', 9); throw Error(); }));
  assert.deepEqual(await a.run([['meta', 'test']]), [{ value: 1 }]);
  assert.throws(() => createWitnessStore(namespace, { backend: 'indexedDB' }));
});
test('subscriptions deliver immutable updates, unsubscribe and demo clear respect namespaces', async () => {
  const { w, connect } = await setup();
  const other = createWitness({ namespace: id() });
  const updates = [];
  const off = w.subscribe(s => updates.push(s));
  await w.propose(spec());
  await other.propose(spec());
  await w.recordObservation({ router: 'local', origin: 'https://b.example' });
  assert.equal(updates.length, 3);
  assert.throws(() => { updates.at(-1).intents.pop(); });
  off();
  await w.clearDemoData();
  assert.equal(updates.length, 3);
  assert.deepEqual(await connect().resume(), updates[0]);
  assert.equal((await other.resume()).intents.length, 1);
});
test('bounded fetch permits exact allowlisted loopback and credential-free HTTPS only', async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls++;
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.referrerPolicy, 'no-referrer');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response('é', { status: 201 });
  };
  for (const url of ['http://localhost:4000/a', 'http://127.0.0.1/a', 'http://[::1]/a', 'https://good.example/a']) {
    const res = await boundedPublicFetch(url, { fetchImpl, allowedUrls: new Set([url]), maxBytes: 2 });
    assert.equal(res.status, 201);
    assert.equal(await res.text(), 'é');
  }
  for (const url of ['http://localhost/a', 'http://127.0.0.1/a', 'https://good.example/b', 'https://good.example/a?x=1'])
    await assert.rejects(boundedPublicFetch(url, { fetchImpl, allowedUrls: ['https://good.example/a'] }), { code: 'ERR_URL_DENIED' });
  for (const url of ['http://localhost.evil.test/a', 'http://foo.example/a', 'file:///public',
    'https://user:pass@good.example/x', 'https://good.example/x#private', 'data:,hi'])
    await assert.rejects(boundedPublicFetch(url, { fetchImpl, allowedUrls: [url] }), { code: 'ERR_URL_DENIED' });
  await assert.rejects(boundedPublicFetch('http://localhost', { fetchImpl }), { code: 'ERR_URL_DENIED' });
  assert.equal(calls, 4);
});
test('bounded fetch cancels oversized streams and rejects excessive declared lengths', async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    start(c) { c.enqueue(new Uint8Array([1, 2])); c.enqueue(new Uint8Array([3])); },
    cancel() { cancelled = true; }
  });
  for (const response of [new Response(stream), new Response('', { headers: { 'Content-Length': '3' } })])
    await assert.rejects(boundedPublicFetch('https://a.example', { maxBytes: 2, fetchImpl: () => response }),
      { code: 'ERR_BYTE_LIMIT' });
  assert.ok(cancelled);
});
test('deadlines cover hung fetch and body, pre-abort skips work and caller abort cleans up', async () => {
  const url = 'https://a.example';
  for (const stalled of [() => new Promise(() => {}), () => new Response(new ReadableStream())]) {
    let signal;
    await assert.rejects(boundedPublicFetch(url, { timeoutMs: 20, fetchImpl: (_, options) => {
      signal = options.signal; return stalled();
    } }), { name: 'TimeoutError' });
    assert.equal(signal.aborted, true);
  }
  const parent = new AbortController();
  let child;
  const pending = boundedPublicFetch(url, { signal: parent.signal, fetchImpl: (_, { signal }) => {
    child = signal; return new Promise(() => {});
  } });
  parent.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.ok(child.aborted);
  let ran = false;
  await assert.rejects(boundedPublicFetch(url, { signal: parent.signal, fetchImpl() { ran = true; } }), { name: 'AbortError' });
  assert.equal(ran, false);
  const fresh = new AbortController();
  await boundedPublicFetch(url, { timeoutMs: 15, signal: fresh.signal,
    fetchImpl: (_, { signal }) => { child = signal; return new Response(null, { status: 204 }); } });
  fresh.abort();
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.equal(child.aborted, false);
});
test('adopters expose independently counted owner mutations and failed negative control', async () => {
  const room = await runRoomReservation(), broken = await runUnsafeAdopter();
  assert.deepEqual([room.before, room.state, room.dispatches, room.saved, room.duplicates], ['unknown', 'committed', 1, 1, 0]);
  assert.deepEqual(auditMutations(broken.records), { ok: false, saved: 2, duplicates: 1 });
  assert.equal(broken.dispatches, 2);
});
test('all 11 deck checks run live, injected unsafe guards cause visible failures', async () => {
  const rows = [];
  const deck = await runFaultDeck({ onRow: row => rows.push(row) });
  assert.equal(deck.ok, true, JSON.stringify(deck.rows));
  assert.equal(deck.passed, 11);
  assert.deepEqual(deck.rows, rows);
  const unsafe = await runFaultDeck({ step() {}, network() {} });
  assert.equal(unsafe.ok, false);
  assert.equal(unsafe.failed, 3);
  assert.equal(guardConsent('😀'.repeat(140)).length, 280);
  assert.throws(() => guardConsent('😀'.repeat(141)));
  assert.throws(() => guardNetwork({ front: 'a', agents: [{ name: 'a', calls: [] }, { name: 'a', calls: [] }] }));
  assert.throws(() => guardNetwork({ front: 'missing', agents: [{ name: 'a', calls: [] }] }));
  guardStep({ path: ['A'], next: 'B', steps: 5, maxSteps: 6 });
});
test('drawer imports without a DOM, registers idempotently and uses safe DOM construction', async () => {
  const { defineDrawer } = await import('../oaw-write-witness-drawer.js');
  const registry = new Map();
  registry.define = (tag, ctor) => { assert.ok(!registry.has(tag)); registry.set(tag, ctor); };
  assert.equal(defineDrawer(registry), defineDrawer(registry));
  assert.equal(registry.size, 1);
  for (const file of ['oaw-write-witness-drawer.js', 'oaw-write-witness.mjs', 'owner-adapter.mjs', 'storage.mjs']) {
    const code = await readFile(new URL('../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /\beval\s*\(|\bnew\s+Function\s*\(|\.innerHTML\s*=/);
    assert.match(code, /^\/\/ SPDX-License-Identifier: Apache-2.0/);
  }
});
