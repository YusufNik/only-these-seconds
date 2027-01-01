// SPDX-License-Identifier: Apache-2.0
import { openStorage } from './storage.mjs';
import { base64Url, canonicalJson, domainHash, keyThumbprint, redactSecrets } from './oaw-write-witness.mjs';
export { verifyOwnerSignature } from './oaw-write-witness.mjs';

const encoder = new TextEncoder();
const validId = id => typeof id === 'string' && id.trim().length > 0;
function validateIds(intentId, idempotencyKey) {
  if (!validId(intentId) || !validId(idempotencyKey)) throw new TypeError('Missing attempt identifiers');
}

export class LostAcknowledgementError extends Error {
  constructor() {
    super('The acknowledgement was lost after durable commit');
    this.name = 'LostAcknowledgementError';
    this.code = 'LOST_ACK_AFTER_COMMIT';
  }
}

async function generateIdentity() {
  const keys = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' },
    false, ['sign', 'verify']);
  const publicKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', keys.publicKey);
  return { privateKey: keys.privateKey, publicKeyJwk, keyThumbprint: await keyThumbprint(publicKeyJwk) };
}
async function sign(identity, fields) {
  const body = { ...fields, publicKeyJwk: identity.publicKeyJwk, keyThumbprint: identity.keyThumbprint };
  const signature = await globalThis.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.privateKey,
    encoder.encode(canonicalJson(['owner/v1', body])));
  return { ...body, signature: base64Url(new Uint8Array(signature)) };
}

function answer({ receipt, record }, replayed) {
  const { status, mutationCount, code, reason, resultVersion } = receipt;
  if (status === 'refused') return { status, code, reason, currentVersion: resultVersion,
    mutated: false, mutationCount, receipt };
  return { status, replayed, mutationCount, receipt, record };
}

export function createOwnerLedger(namespace, options = {}) {
  if (!validId(namespace)) throw new TypeError('Missing owner namespace');
  const db = openStorage('oaw-owner/v1/' + namespace, ['attempts', 'versions', 'records', 'meta'], options);
  const now = options.now ?? Date.now;
  async function identity() {
    const [existing] = await db.run([['meta', 'identity']]);
    if (existing) return existing;
    const candidate = await generateIdentity();
    return db.run([['meta', 'identity']], ([winner], tx) => {
      if (winner) return winner;
      tx.put('meta', 'identity', candidate);
      return candidate;
    });
  }

  async function write(input, fence) {
    const { intentId, idempotencyKey, injectDropReply = false } = input;
    validateIds(intentId, idempotencyKey);
    const resource = fence ? null : input.resource;
    const expectedVersion = fence ? null : input.expectedVersion;
    const payloadDigest = fence ? null : input.payloadDigest;
    const reason = fence ? redactSecrets(input.reason || 'Attempt closed by owner') : null;
    const payload = fence || input.payload === undefined ? null : JSON.parse(canonicalJson(input.payload));
    const keyCommitment = await domainHash('idem/v1', [idempotencyKey]);
    const keys = await identity();
    const reads = [['attempts', keyCommitment], ['meta', 'mutationCount']];
    if (!fence && validId(resource)) reads.push(['versions', resource]);
    // Sign a candidate outside IDB. Recheck every read under one write lock,
    // including the global counter, before publishing the receipt and the record.
    while (true) {
      const [prior, count = 0, version] = await db.run(reads);
      if (prior) {
        if (fence || prior.receipt.code === 'ATTEMPT_FENCED') return answer(prior, true);
        if (prior.receipt.payloadDigest !== payloadDigest) return {
          status: 'refused', code: 'IDEMPOTENCY_CONFLICT', reason: 'Key already bound to a different payload'
        };
        return answer(prior, true);
      }
      if (!fence) {
        if (!validId(resource) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 ||
            payload === null) throw new TypeError('Invalid owner request');
        canonicalJson({ [resource]: 0 });
        if (payloadDigest !== await domainHash('args/v1', [payload])) return {
          status: 'refused', code: 'PAYLOAD_MISMATCH', reason: 'Argument digest does not match the payload'
        };
      }
      const current = version?.value ?? 0;
      const stale = !fence && expectedVersion !== current;
      const mutated = !fence && !stale;
      const mutationCount = count + Number(mutated);
      const resultVersion = fence ? null : current + Number(mutated);
      if (!Number.isSafeInteger(mutationCount) || (!fence && !Number.isSafeInteger(resultVersion)))
        throw new RangeError('Ledger counter exhausted');
      const fields = { intentId, keyCommitment, payloadDigest, resource, expectedVersion,
        resultVersion, mutationCount, mutated };
      if (mutated) Object.assign(fields, { status: 'committed', committedAt: now() });
      else Object.assign(fields, { status: 'refused', refusedAt: now(),
        code: fence ? 'ATTEMPT_FENCED' : 'STALE_VERSION',
        reason: fence ? reason : 'Resource version changed' });
      const receipt = await sign(keys, fields);
      const record = mutated ? { intentId, keyCommitment, resource, payload, payloadDigest, resultVersion,
        mutationCount, committedAt: receipt.committedAt } : null;
      const saved = await db.run(reads, ([other, total = 0, latest], tx) => {
        if (other || total !== count || latest?.value !== version?.value) return false;
        // The replay/lookup response stays small and never exposes owner-local bytes.
        // Only the records store holds the attachment, cloned by the same transaction.
        tx.put('attempts', keyCommitment, { receipt, record });
        if (mutated) {
          tx.put('meta', 'mutationCount', mutationCount);
          tx.put('versions', resource, { resource, value: resultVersion });
          tx.put('records', mutationCount, input.attachment === undefined
            ? record : { ...record, attachment: input.attachment });
        }
        return true;
      });
      if (!saved) continue;
      if (mutated && injectDropReply === true) throw new LostAcknowledgementError();
      return answer({ receipt, record }, false);
    }
  }

  async function lookup({ intentId, idempotencyKey }) {
    validateIds(intentId, idempotencyKey);
    const [entry] = await db.run([['attempts', await domainHash('idem/v1', [idempotencyKey])]]);
    if (!entry || entry.receipt.intentId !== intentId) return { found: false, status: 'not_found' };
    return { found: true, ...answer(entry, true), record: entry.record };
  }
  async function getStats() {
    const { keyThumbprint, publicKeyJwk } = await identity();
    const [mutationCount = 0, versions, records] = await db.run([['meta', 'mutationCount'], ['versions'], ['records']]);
    return { mutationCount, versions: Object.fromEntries(versions.map(v => [v.resource, v.value])),
      records, keyThumbprint, publicKeyJwk };
  }
  return { accept: request => write(request, false), closeAttempt: request => write(request, true),
    lookup, getStats, dispose: db.dispose };
}
