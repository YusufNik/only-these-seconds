// SPDX-License-Identifier: Apache-2.0
import { openStorage } from './storage.mjs';

const encoder = new TextEncoder();
const GENESIS = '0'.repeat(64);
const forbidden = new Set(['__proto__', 'constructor', 'prototype']);
const isText = v => typeof v === 'string' && v.trim().length > 0;
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const isHash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const uuid = () => globalThis.crypto.randomUUID();
const error = (code, message = code) => Object.assign(new Error(message), { code });
function requireTrue(value, code = 'ERR_INVALID_PROOF') {
  if (!value) throw error(code);
}
function validateString(s) {
  if (/[\uD800-\uDFFF]/u.test(s)) throw new TypeError('Lone surrogate');
  return s;
}
function validateKey(k) {
  if (forbidden.has(k)) throw new SyntaxError('Forbidden object key');
  return validateString(k);
}

export function canonicalJson(value) {
  const path = new Set();
  function encode(v) {
    if (typeof v === 'string') return JSON.stringify(validateString(v));
    if (v === null || typeof v === 'boolean' || Number.isFinite(v)) return JSON.stringify(v);
    if (typeof v !== 'object' || path.has(v)) throw new TypeError('Invalid or cyclic JSON value');
    const array = Array.isArray(v);
    const proto = Object.getPrototypeOf(v);
    if (!array && proto !== Object.prototype && proto !== null) throw new TypeError('Expected plain JSON');
    path.add(v);
    const keys = Object.keys(v);
    if (Reflect.ownKeys(v).length !== keys.length + Number(array) || (array && keys.length !== v.length))
      throw new TypeError('Hidden property or sparse array');
    if (!array) keys.sort(); // ECMAScript lexicographic UTF-16 code unit order
    const parts = keys.map((key, i) => {
      const desc = Object.getOwnPropertyDescriptor(v, key);
      if (!Object.hasOwn(desc, 'value') || (array && key !== String(i))) throw new TypeError('Invalid JSON property');
      return (array ? '' : JSON.stringify(validateKey(key)) + ':') + encode(desc.value);
    });
    path.delete(v);
    return array ? '[' + parts.join(',') + ']' : '{' + parts.join(',') + '}';
  }
  return encode(value);
}

export function parseStrictJson(text) {
  if (typeof text !== 'string') throw new TypeError('Expected JSON text');
  // Inspect complete string tokens before JSON.parse can discard repeated members.
  // Decode escapes so "a" and "\u0061" count as the same name.
  const scopes = [];
  for (const { 0: token, index } of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else {
      let p = index + token.length;
      while (p < text.length && /[ \r\n\t]/.test(text[p])) p++;
      if (text[p] !== ':') continue;
      const name = validateKey(JSON.parse(token));
      const keys = scopes.at(-1);
      if (!keys || keys.has(name)) throw new SyntaxError('Duplicate or misplaced object key');
      keys.add(name);
    }
  }
  const value = JSON.parse(text);
  canonicalJson(value);
  return value;
}

export async function sha256Hex(input) {
  const data = typeof input === 'string' ? encoder.encode(validateString(input)) : input;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

// payload is the tuple of fields following the domain tag. Wrap array-valued arguments once.
export function domainHash(domainTag, payload) {
  requireTrue(isText(domainTag), 'ERR_DOMAIN');
  return sha256Hex(canonicalJson([domainTag, ...(Array.isArray(payload) ? payload : [payload])]));
}

export function redactSecrets(text) {
  return String(text)
    .replace(/\bBearer[ \t]+[^\s"',;<>]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk-or-|gsk_|sk-|otk_|AIza|gho_|hf_)[\w.~+/=-]+/gi, '[REDACTED]');
}

const sensitiveKey = /^(?:api[_-]?key|authorization|password|secret|access[_-]?token|idempotency[_-]?key|provider[_-]?key|private[_-]?key)$/i;
function scrub(v) {
  if (typeof v === 'string') return redactSecrets(v);
  if (Array.isArray(v)) return v.map(scrub);
  if (!isObject(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, item]) =>
    [redactSecrets(k), sensitiveKey.test(k) ? '[REDACTED]' : scrub(item)]));
}
function publicCopy(value) {
  const json = canonicalJson(value);
  const copy = JSON.parse(json);
  requireTrue(canonicalJson(scrub(copy)) === json, 'ERR_SECRET_IN_PUBLIC_DATA');
  return copy;
}

// Random base64url can itself contain a key-like prefix. Check the entire
// signed record except for its fixed-length, independently verified binary fields.
function copyEvidence(value) {
  if (!value?.signature || !value?.publicKeyJwk) return publicCopy(value);
  const copy = JSON.parse(canonicalJson(value));
  const { signature, keyThumbprint, publicKeyJwk: { x, y, ...jwk }, ...fields } = copy;
  requireTrue(decode64(signature).length === 64 && decode64(keyThumbprint).length === 32 &&
    decode64(x).length === 32 && decode64(y).length === 32, 'ERR_OWNER_SIGNATURE');
  publicCopy({ ...fields, publicKeyJwk: jwk });
  return copy;
}
function copyBundle(bundle) {
  const copy = JSON.parse(canonicalJson(bundle));
  const filtered = copy.events.map(event => {
    if (!event.data?.ownerEvidence) return event;
    copyEvidence(event.data.ownerEvidence);
    return { ...event, data: { ...event.data, ownerEvidence: null } };
  });
  publicCopy({ ...copy, events: filtered });
  return copy;
}

async function withDeadline(work, timeoutMs, signal) {
  requireTrue(Number.isSafeInteger(timeoutMs) && timeoutMs > 0 && timeoutMs <= 2147483647, 'ERR_TIMEOUT_VALUE');
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  const timer = setTimeout(() => controller.abort(new DOMException('Deadline exceeded', 'TimeoutError')), timeoutMs);
  signal?.addEventListener('abort', abort, { once: true });
  let fail;
  const stopped = new Promise((_, reject) => {
    fail = () => reject(controller.signal.reason);
    controller.signal.addEventListener('abort', fail, { once: true });
  });
  try {
    return await Promise.race([stopped, work(controller.signal)]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', fail);
  }
}

export async function boundedPublicFetch(url, {
  signal, allowedUrls, timeoutMs = 8000, maxBytes = 1048576, fetchImpl = globalThis.fetch
} = {}) {
  const target = new URL(url);
  const loopback = target.hostname === 'localhost' || target.hostname === '[::1]' || /^127\.\d+\.\d+\.\d+$/.test(target.hostname);
  const listed = allowedUrls != null && Array.from(allowedUrls).some(u => new URL(u).href === target.href);
  requireTrue(!target.username && !target.password && !target.hash &&
    (allowedUrls == null || listed) &&
    (target.protocol === 'https:' || (target.protocol === 'http:' && loopback && listed)), 'ERR_URL_DENIED');
  requireTrue(Number.isSafeInteger(maxBytes) && maxBytes >= 0, 'ERR_BYTE_LIMIT');
  return withDeadline(async deadline => {
    const response = await fetchImpl(target.href, {
      signal: deadline, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer'
    });
    const reader = response.body?.getReader();
    const cancel = () => { reader?.cancel().catch(() => {}); };
    deadline.addEventListener('abort', cancel, { once: true });
    try {
      deadline.throwIfAborted();
      requireTrue(!response.redirected && (!response.url || response.url === target.href), 'ERR_URL_DENIED');
      requireTrue(Number(response.headers.get('content-length') ?? 0) <= maxBytes, 'ERR_BYTE_LIMIT');
      const chunks = [];
      let length = 0;
      while (reader) {
        const { done, value } = await reader.read();
        deadline.throwIfAborted();
        if (done) break;
        length += value.byteLength;
        requireTrue(length <= maxBytes, 'ERR_BYTE_LIMIT');
        chunks.push(value);
      }
      const headers = new Headers(response.headers);
      headers.delete('content-encoding');
      headers.delete('content-length');
      return new Response(reader ? new Blob(chunks) : null, {
        headers, status: response.status, statusText: response.statusText
      });
    } catch (cause) {
      cancel();
      throw cause;
    } finally {
      deadline.removeEventListener('abort', cancel);
      reader?.releaseLock();
    }
  }, timeoutMs, signal);
}

export function base64Url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
function decode64(s) {
  requireTrue(typeof s === 'string' && /^[a-zA-Z0-9_-]+$/.test(s));
  const bytes = Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
  requireTrue(base64Url(bytes) === s);
  return bytes;
}
export async function keyThumbprint(jwk) {
  const { crv, kty, x, y } = jwk;
  requireTrue(!Object.hasOwn(jwk, 'd') && crv === 'P-256' && kty === 'EC' &&
    decode64(x).length === 32 && decode64(y).length === 32, 'ERR_OWNER_KEY');
  const hash = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(canonicalJson({ crv, kty, x, y })));
  return base64Url(new Uint8Array(hash));
}
export async function verifyOwnerSignature(receipt, publicKeyJwk) {
  try {
    const { signature, ...body } = JSON.parse(canonicalJson(receipt));
    const thumb = await keyThumbprint(body.publicKeyJwk);
    if (thumb !== body.keyThumbprint || (publicKeyJwk && thumb !== await keyThumbprint(publicKeyJwk))) return false;
    const key = await globalThis.crypto.subtle.importKey('jwk', body.publicKeyJwk,
      { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await globalThis.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, decode64(signature),
      encoder.encode(canonicalJson(['owner/v1', body])));
  } catch { return false; }
}

const proposalFields = ['caller', 'owner', 'network', 'action', 'effect', 'resourceRef',
  'expectedVersion', 'expiry', 'policyHash', 'peerRevision', 'publicArgs'];
const select = (obj, keys) => Object.fromEntries(keys.map(k => [k, obj[k]]));
const version = v => isText(v) || (Number.isSafeInteger(v) && v >= 0);
function checkSpec(s) {
  requireTrue(['caller', 'owner', 'network', 'action', 'resourceRef', 'policyHash'].every(k => isText(s[k])) &&
    ['write', 'irreversible'].includes(s.effect) && version(s.expectedVersion) && version(s.peerRevision) &&
    Number.isSafeInteger(s.expiry) && s.expiry > 0 && (isObject(s.publicArgs) || Array.isArray(s.publicArgs)), 'ERR_INVALID_PROPOSAL');
}
const argsDigest = args => domainHash('args/v1', [args]);
const proposalDigest = p => domainHash('proposal/v1', [p.intentId, p.keyCommitment, p.caller, p.owner, p.network,
  p.action, p.effect, p.resourceRef, p.expectedVersion, p.expiry, p.policyHash, p.peerRevision, p.argsHash]);
const displayedDigest = p => domainHash('display/v1', [p]);
const evidenceDigest = evidence => domainHash('owner-evidence/v1', [evidence]);
const terminal = state => state === 'committed' || state === 'refused';
const locked = state => ['prepared', 'dispatching', 'unknown'].includes(state);

function eventDigest(type, d, p, confirmation, dispatch) {
  switch (type) {
    case 'prepared': return p.proposalHash;
    case 'reviewed': return domainHash('confirm/v1',
      [p.proposalHash, d.displayedFieldsHash, d.decision, d.role, d.reviewNonce, d.time]);
    case 'dispatching': return domainHash('dispatch/v1',
      [p.proposalHash, confirmation, d.actualArgsHash, d.requestId, d.transport, d.time]);
    default: return domainHash('outcome/v1', [dispatch, type, d.ownerEvidenceHash, d.resultVersion, d.time]);
  }
}
async function makeEvent(record, type, data) {
  const index = record.count + 1, prevHead = record.head;
  const digest = await eventDigest(type, data, record.proposal, record.confirmation, record.dispatch);
  const head = await domainHash('event/v1', [record.proposal.intentId, index, prevHead, type, digest]);
  return { index, prevHead, type, data, digest, head };
}
function advance(record, event) {
  const next = { ...record, head: event.head, count: event.index, state: event.type };
  if (event.data.time !== undefined) next.lastTime = event.data.time;
  if (event.type === 'reviewed') {
    next.confirmation = event.digest;
    if (event.data.decision !== 'approve') next.state = event.data.decision === 'expired' ? 'expired' : 'cancelled';
  }
  if (event.type === 'dispatching') next.dispatch = event.digest;
  if (terminal(event.type)) next.resultVersion = event.data.resultVersion;
  return next;
}

function exact(obj, keys) {
  requireTrue(isObject(obj) && Object.keys(obj).length === keys.length && keys.every(k => Object.hasOwn(obj, k)));
}
async function checkEvidence(e, p, state, resultVersion, pin) {
  requireTrue(isObject(e) && Object.keys(e).length > 0);
  if (state === 'refused') requireTrue(e.mutated === false ||
    (e.mutated === undefined && e.mutationCount === 0), 'ERR_OWNER_REFUSAL');
  if (pin || Object.hasOwn(e, 'signature') || Object.hasOwn(e, 'publicKeyJwk')) {
    requireTrue(await verifyOwnerSignature(e, pin), 'ERR_OWNER_SIGNATURE');
    requireTrue(e.intentId === p.intentId && e.keyCommitment === p.keyCommitment &&
      e.status === state && e.resultVersion === resultVersion, 'ERR_OWNER_BINDING');
    requireTrue(e.mutated === (state === 'committed'), 'ERR_OWNER_BINDING');
    if (state === 'refused' && e.code === 'ATTEMPT_FENCED') {
      requireTrue(e.payloadDigest === null);
    } else {
      requireTrue(e.payloadDigest === p.argsHash && e.resource === p.resourceRef &&
        e.expectedVersion === p.expectedVersion, 'ERR_OWNER_BINDING');
    }
    return true;
  }
  // Custom evidence has already passed the host verifier at recording time.
  // Offline, an unpinned opaque object only proves inclusion in this chain.
  return false;
}

export async function verifyProof(bundle, { trustedHead, publicKeyJwk } = {}) {
  try {
    const b = copyBundle(typeof bundle === 'string' ? parseStrictJson(bundle) : bundle);
    exact(b, ['format', 'chainId', 'proposal', 'events', 'state', 'head']);
    const p = b.proposal;
    exact(p, [...proposalFields, 'intentId', 'keyCommitment', 'argsHash', 'proposalHash']);
    checkSpec(p);
    requireTrue(b.format === 'oaw-write-witness/v1' && isText(b.chainId) && b.chainId === p.intentId &&
      isHash(p.keyCommitment) && Array.isArray(b.events) && b.events.length > 0 && b.events.length <= 5);
    requireTrue(p.argsHash === await argsDigest(p.publicArgs) && p.proposalHash === await proposalDigest(p));
    let record = { count: 0, head: GENESIS, proposal: p }, ownerVerified = false;
    let lastTime = 0;
    for (const event of b.events) {
      exact(event, ['index', 'prevHead', 'type', 'data', 'digest', 'head']);
      const { type, data: d } = event;
      if (type === 'prepared') {
        exact(d, []);
        requireTrue(record.count === 0);
      } else {
        requireTrue(Number.isSafeInteger(d.time) && d.time >= lastTime);
        lastTime = d.time;
        if (type === 'reviewed') {
          exact(d, ['displayedFieldsHash', 'decision', 'role', 'reviewNonce', 'time']);
          requireTrue(record.state === 'prepared' && d.displayedFieldsHash === await displayedDigest(p) &&
            ['approve', 'decline', 'expired'].includes(d.decision) && isText(d.role) && isText(d.reviewNonce) &&
            (d.decision === 'expired' ? d.time >= p.expiry : d.time < p.expiry));
        } else if (type === 'dispatching') {
          exact(d, ['actualArgsHash', 'requestId', 'transport', 'time']);
          requireTrue(record.state === 'reviewed' && d.time < p.expiry && isText(d.transport) &&
            isText(d.requestId) && d.actualArgsHash === p.argsHash, 'ERR_INVALID_DISPATCH');
        } else {
          exact(d, ['ownerEvidence', 'ownerEvidenceHash', 'resultVersion', 'time']);
          requireTrue(d.ownerEvidenceHash === await evidenceDigest(d.ownerEvidence));
          if (type === 'unknown') {
            requireTrue(record.state === 'dispatching' && d.ownerEvidence === null && d.resultVersion === null);
          } else {
            requireTrue(terminal(type) && ['dispatching', 'unknown'].includes(record.state));
            requireTrue(version(d.resultVersion) || (type === 'refused' && d.resultVersion === null));
            ownerVerified = await checkEvidence(d.ownerEvidence, p, type, d.resultVersion, publicKeyJwk);
          }
        }
      }
      const expected = await makeEvent(record, type, d);
      requireTrue(event.index === expected.index && event.prevHead === expected.prevHead &&
        event.digest === expected.digest && event.head === expected.head, 'ERR_CHAIN');
      record = advance(record, expected);
    }
    requireTrue(record.state !== 'reviewed' && record.state === b.state && record.head === b.head);
    requireTrue(trustedHead === undefined || b.head === trustedHead, 'ERR_TRUSTED_HEAD');
    return { ok: true, valid: true, state: b.state, head: b.head, ownerVerified, pinned: ownerVerified && !!publicKeyJwk };
  } catch (cause) {
    return { ok: false, valid: false, code: cause?.code ?? 'ERR_INVALID_PROOF' };
  }
}

export function createWitnessStore(namespace, options) {
  requireTrue(isText(namespace), 'ERR_NAMESPACE');
  return openStorage('oaw-witness/v1/' + namespace, ['locks', 'intents', 'events', 'meta'], options);
}

function freezeTree(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freezeTree(child);
    Object.freeze(value);
  }
  return value;
}
function view(r) {
  return { ...r.proposal, actionFamily: r.actionFamily, state: r.state, head: r.head,
    locked: locked(r.state), dispatches: Number(!!r.dispatch), resultVersion: r.resultVersion ?? null };
}
function checkPrepared(r) {
  requireTrue(r, 'ERR_INTENT_NOT_FOUND');
  if (r.state === 'unknown') throw error('ERR_INTENT_LOCKED_UNKNOWN');
  requireTrue(r.state === 'prepared', 'ERR_INTENT_NOT_PREPARED');
}

export function createWitness(config = {}) {
  const {
    namespace = 'default', store = createWitnessStore(namespace, config), policy, transport,
    ownerVerifier, publicKeyJwk, now = Date.now, timeoutMs = 8000
  } = config;
  const listeners = new Set();
  let channel, refreshId = 0;
  let snapshot = freezeTree({ intents: [], locks: [], observations: [], dispatches: 0, saved: 0, duplicates: 0 });
  async function refresh() {
    const id = ++refreshId;
    const [records, locks, observations = []] = await store.run([['intents'], ['locks'], ['meta', 'observations']]);
    if (id !== refreshId) return snapshot;
    const intents = records.sort((a, b) => b.createdAt - a.createdAt).map(view);
    const { saved, duplicates } = auditMutations(intents.filter(r => r.state === 'committed'));
    const dispatches = intents.reduce((n, r) => n + r.dispatches, 0);
    snapshot = freezeTree({ intents, locks, observations, dispatches, saved, duplicates });
    for (const listener of listeners) {
      try { listener(snapshot); } catch { /* A view must never interfere with a write. */ }
    }
    return snapshot;
  }
  async function changed() {
    if (channel) channel.postMessage('refresh');
    else if (store.backend === 'indexedDB' && globalThis.BroadcastChannel) {
      const sender = new BroadcastChannel('oaw-witness/v1/' + namespace);
      sender.postMessage('refresh');
      sender.close();
    }
    return refresh();
  }
  function subscribe(listener) {
    listeners.add(listener);
    if (!channel && store.backend === 'indexedDB' && globalThis.BroadcastChannel) {
      channel = new BroadcastChannel('oaw-witness/v1/' + namespace);
      channel.onmessage = () => { refresh().catch(() => {}); };
    }
    listener(snapshot);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) { channel?.close(); channel = null; }
    };
  }
  async function read(intentId) {
    requireTrue(isText(intentId), 'ERR_INTENT_NOT_FOUND');
    const [r] = await store.run([['intents', intentId]]);
    requireTrue(r, 'ERR_INTENT_NOT_FOUND');
    return r;
  }
  // Compare the previously hashed head and the owning lock inside the same transaction.
  async function append(r, events) {
    const intentId = r.proposal.intentId;
    const next = events.reduce(advance, r);
    await store.run([['intents', intentId], ['locks', r.scope], ['events', intentId]], ([current, lock, log], tx) => {
      if (current?.state === 'unknown' && r.state === 'prepared') throw error('ERR_INTENT_LOCKED_UNKNOWN');
      requireTrue(current?.head === r.head && current.state === r.state && lock === intentId &&
        log?.length === r.count && log.at(-1).head === r.head, 'ERR_INTENT_CHANGED');
      if (next.state === 'dispatching') requireTrue(now() < r.proposal.expiry, 'ERR_INTENT_EXPIRED');
      tx.put('events', intentId, [...log, ...events]);
      tx.put('intents', intentId, next);
      if (!locked(next.state)) tx.delete('locks', r.scope);
    });
    await changed();
    return next;
  }
  async function outcome(r, proof) {
    if (!proof && r.state === 'unknown') return read(r.proposal.intentId);
    const ownerEvidence = proof?.evidence ?? null;
    const data = { ownerEvidence, ownerEvidenceHash: await evidenceDigest(ownerEvidence),
      resultVersion: proof?.resultVersion ?? null, time: Math.max(now(), r.lastTime ?? 0) };
    const event = await makeEvent(r, proof?.state ?? 'unknown', data);
    try {
      return await append(r, [event]);
    } catch (cause) {
      if (cause.code !== 'ERR_INTENT_CHANGED') throw cause;
      const current = await read(r.proposal.intentId);
      // Another tab may have resumed during our request. Its lock remains authoritative.
      if (terminal(current.state) || current.state === 'unknown') return current;
      throw cause;
    }
  }
  async function reviewEvent(r, decision, role, time) {
    return makeEvent(r, 'reviewed', { displayedFieldsHash: await displayedDigest(r.proposal),
      decision, role, reviewNonce: uuid(), time });
  }
  async function expire(r) {
    await append(r, [await reviewEvent(r, 'expired', 'system', now())]);
  }
  async function resume() {
    const [records] = await store.run([['intents']]);
    for (const r of records) {
      if (r.state === 'dispatching') await outcome(r, null);
      if (r.state === 'prepared' && now() >= r.proposal.expiry) {
        try { await expire(r); } catch (e) { if (e.code !== 'ERR_INTENT_CHANGED') throw e; }
      }
    }
    return refresh();
  }
  async function propose(spec) {
    const prepared = policy?.prepare ? await policy.prepare(spec) : spec;
    requireTrue(isObject(prepared), 'ERR_INVALID_PROPOSAL');
    const s = select(prepared, proposalFields);
    if (typeof s.expiry === 'string') s.expiry = Date.parse(s.expiry);
    checkSpec(s);
    const actionFamily = prepared.actionFamily ?? s.action;
    requireTrue(isText(actionFamily), 'ERR_ACTION_FAMILY');
    const proposal = publicCopy(s);
    publicCopy(actionFamily);
    const scope = canonicalJson([proposal.caller, proposal.owner, actionFamily, proposal.resourceRef]);
    const intentId = uuid(), idempotencyKey = uuid();
    Object.assign(proposal, { intentId, keyCommitment: await domainHash('idem/v1', [idempotencyKey]),
      argsHash: await argsDigest(proposal.publicArgs) });
    proposal.proposalHash = await proposalDigest(proposal);
    const initial = { proposal, scope, actionFamily, idempotencyKey, createdAt: now(), count: 0, head: GENESIS };
    const event = await makeEvent(initial, 'prepared', {});
    const r = advance(initial, event);
    while (true) {
      const existing = await store.run([['locks', scope]], ([owner], tx) => {
        if (owner) return owner;
        requireTrue(now() < proposal.expiry, 'ERR_INTENT_EXPIRED');
        tx.put('locks', scope, intentId);
        tx.put('intents', intentId, r);
        tx.put('events', intentId, [event]);
      });
      if (!existing) {
        await changed();
        return { ...view(r), reusedLocked: false };
      }
      const current = await read(existing);
      if (!locked(current.state)) continue;
      if (current.state === 'prepared' && now() >= current.proposal.expiry) {
        try { await expire(current); } catch (e) { if (e.code !== 'ERR_INTENT_CHANGED') throw e; }
        continue;
      }
      await refresh();
      return { ...view(current), reusedLocked: true };
    }
  }
  async function verifyAnswer(raw, proposal) {
    if (!isObject(raw) || !Object.keys(raw).length || raw.found === false || raw.status === 404 ||
        raw.status === 'not_found' || raw.httpStatus === 404) return null;
    const verdict = ownerVerifier ? await ownerVerifier(raw, proposal) : null;
    if (ownerVerifier) {
      if (verdict !== true && verdict?.verified !== true) return null;
    } else if (!publicKeyJwk) return null;
    const status = verdict?.state ?? verdict?.status ?? raw.status;
    if (!terminal(status) || (terminal(raw.status) && raw.status !== status)) return null;
    const evidence = copyEvidence(verdict?.receipt ?? verdict?.evidence ?? raw.receipt ?? raw.evidence);
    const resultVersion = verdict?.resultVersion ?? evidence.resultVersion ?? raw.resultVersion ?? null;
    if (!version(resultVersion) && !(status === 'refused' && resultVersion === null)) return null;
    publicCopy(resultVersion);
    if (status === 'refused' && verdict?.mutated === true) return null;
    if (status === 'refused' && !evidence.signature && verdict?.mutated === false && evidence.mutated === undefined)
      evidence.mutated = false;
    await checkEvidence(evidence, proposal, status, resultVersion, publicKeyJwk);
    return { evidence, state: status, resultVersion };
  }
  async function attempt(r, method, request) {
    let proof = null;
    try {
      proof = await withDeadline(async signal => {
        const raw = await transport[method](Object.freeze({ ...request, signal }));
        return verifyAnswer(raw, freezeTree(structuredClone(r.proposal)));
      }, timeoutMs);
    } catch { /* Transport failures and unverifiable answers cannot authorize a retry. */ }
    return view(await outcome(r, proof));
  }
  async function reviewAndSend(intentId, { confirmFn, role = 'visitor' } = {}) {
    const r = await read(intentId);
    checkPrepared(r);
    const p = r.proposal;
    const [lock] = await store.run([['locks', r.scope]]);
    requireTrue(lock === intentId, 'ERR_INTENT_CHANGED');
    if (now() >= p.expiry) {
      await expire(r);
      throw error('ERR_INTENT_EXPIRED');
    }
    requireTrue(typeof confirmFn === 'function' && isText(role), 'ERR_CONFIRMATION_REQUIRED');
    requireTrue(typeof transport?.sendOnce === 'function', 'ERR_TRANSPORT');
    const transportName = transport.name ?? 'site-action';
    requireTrue(isText(transportName), 'ERR_TRANSPORT');
    publicCopy([role, transportName]);
    requireTrue(p.proposalHash === await proposalDigest(p) && p.argsHash === await argsDigest(p.publicArgs) &&
      p.keyCommitment === await domainHash('idem/v1', [r.idempotencyKey]), 'ERR_PROPOSAL_CHANGED');
    const review = freezeTree(publicCopy(p));
    const approved = await confirmFn(review) === true;
    const time = now();
    if (time >= p.expiry) {
      await expire(r);
      throw error('ERR_INTENT_EXPIRED');
    }
    const confirmation = await reviewEvent(r, approved ? 'approve' : 'decline', role, time);
    if (!approved) return view(await append(r, [confirmation]));
    const payload = freezeTree(publicCopy(transport.prepareArgs ? await transport.prepareArgs(review) : review.publicArgs));
    const actualArgsHash = await argsDigest(payload);
    requireTrue(actualArgsHash === p.argsHash, 'ERR_ARGS_MISMATCH');
    const requestId = uuid();
    const dispatch = await makeEvent(advance(r, confirmation), 'dispatching', {
      actualArgsHash, requestId, transport: transportName, time: Math.max(now(), time)
    });
    const sending = await append(r, [confirmation, dispatch]);
    return attempt(sending, 'sendOnce', {
      ...review, proposal: review, idempotencyKey: r.idempotencyKey, payload, resource: p.resourceRef,
      actualArgsHash, payloadDigest: actualArgsHash, requestId
    });
  }
  async function reconcile(intentId) {
    const r = await read(intentId);
    if (terminal(r.state)) return view(r);
    requireTrue(r.state === 'unknown', 'ERR_NOT_UNKNOWN');
    return attempt(r, 'status', { intentId, idempotencyKey: r.idempotencyKey,
      proposal: freezeTree(structuredClone(r.proposal)) });
  }
  async function exportProof(intentId) {
    requireTrue(isText(intentId), 'ERR_INTENT_NOT_FOUND');
    const [r, events] = await store.run([['intents', intentId], ['events', intentId]]);
    requireTrue(r, 'ERR_INTENT_NOT_FOUND');
    return copyBundle({ format: 'oaw-write-witness/v1', chainId: intentId, proposal: r.proposal,
      events, state: r.state, head: r.head });
  }
  async function recordObservation(entry) {
    const value = scrub(JSON.parse(canonicalJson(entry)));
    requireTrue(isObject(value), 'ERR_OBSERVATION');
    const clean = { ...value, time: now() };
    await store.run([['meta', 'observations']], ([list = []], tx) =>
      tx.put('meta', 'observations', [...list.slice(-199), clean]));
    await changed();
    return clean;
  }
  async function clearDemoData() {
    await store.run([], (_, tx) => {
      for (const name of ['locks', 'intents', 'events', 'meta']) tx.clear(name);
    });
    return changed();
  }
  return { resume, propose, reviewAndSend, reconcile, recordObservation, exportProof,
    verifyProof: (bundle, options) => verifyProof(bundle, { publicKeyJwk, ...options }),
    runFaultDeck, subscribe, getSnapshot: () => snapshot, clearDemoData };
}

export function auditMutations(records) {
  const seen = new Set();
  for (const { intentId } of records) {
    requireTrue(isText(intentId), 'ERR_INVALID_RECORD');
    seen.add(intentId);
  }
  const duplicates = records.length - seen.size;
  return { ok: duplicates === 0, saved: records.length, duplicates };
}

// Small guards for normalized host inputs. An active composition path is not a history of calls.
export function guardNetwork({ front, agents }) {
  requireTrue(Array.isArray(agents) && agents.length > 0, 'ERR_NETWORK');
  const names = new Set(agents.map(a => a.name));
  requireTrue(names.size === agents.length && names.has(front) && agents.every(a =>
    isText(a.name) && Array.isArray(a.calls) && a.calls.every(ref => names.has(ref))), 'ERR_NETWORK');
}
export function guardStep({ path, next, steps, maxSteps }) {
  requireTrue(!path.includes(next), 'ERR_CYCLE');
  requireTrue(Number.isSafeInteger(steps) && steps >= 0 && Number.isSafeInteger(maxSteps) &&
    steps < maxSteps, 'ERR_STEP_BUDGET');
}
export function guardConsent(text) {
  requireTrue(isText(text) && [...validateString(text)].length <= 140, 'ERR_CONSENT_LENGTH');
  return text;
}

export function tamperOneByte(proof) {
  const copy = structuredClone(proof);
  const hash = copy.events[0].digest;
  copy.events[0].digest = (hash[0] === '0' ? '1' : '0') + hash.slice(1);
  return copy;
}

async function expectBlock(code, work) {
  try { await work(); }
  catch (e) {
    if (e.code === code || e.name === code) return;
    throw e;
  }
  throw error('ERR_GUARD_DID_NOT_BLOCK');
}

export async function runFaultDeck(adapters = {}) {
  const rows = [];
  const { onRow, network = guardNetwork, step = guardStep, consent = guardConsent,
    fetchPublic = boundedPublicFetch } = adapters;
  const room = adapters.room ?? (await import('./examples/clean-adopter/room-reservation.mjs')).runRoomReservation;
  const unsafe = adapters.unsafe ?? (await import('./examples/broken-control/unsafe-adopter.mjs')).runUnsafeAdopter;
  async function run(name, test) {
    let row;
    try { row = { name, pass: true, detail: await test() }; }
    catch (e) { row = { name, pass: false, detail: redactSecrets(e?.code || e?.name || 'Check failed') }; }
    rows.push(Object.freeze(row));
    onRow?.(row);
  }
  function check(condition) { requireTrue(condition, 'ERR_AUDIT'); }
  function clean(r) {
    check(r.ok && r.verification.pinned && r.state === 'committed' &&
      r.dispatches === 1 && r.saved === 1 && r.duplicates === 0);
  }
  let sample;
  await run('Clean Adopter', async () => {
    sample = await room({ injectDropReply: false });
    clean(sample);
    check(sample.before === 'committed');
    return '1 dispatch · 1 saved · 0 dupes';
  });
  await run('Lost reply + reload', async () => {
    const r = await room();
    clean(r);
    check(r.before === 'unknown' && r.proof.events.map(e => e.type).join('/') ===
      'prepared/reviewed/dispatching/unknown/committed');
    return 'Unknown → checked → committed';
  });
  await run('Competing tabs', async () => {
    const r = await room({ compete: true, injectDropReply: false });
    clean(r);
    check(r.blocked);
    return 'Second dispatch blocked';
  });
  await run('Broken Control', async () => {
    const r = await unsafe();
    check(!r.ok && r.saved === 2 && r.duplicates === 1 && r.dispatches === 2);
    return '2 mutations — CAUGHT!';
  });
  await run('One-byte tamper', async () => {
    check(sample?.verification.pinned && !(await verifyProof(tamperOneByte(sample.proof),
      { publicKeyJwk: sample.publicKeyJwk })).ok);
    return 'Altered digest rejected';
  });
  await run('Invalid network', async () => {
    await network({ front: 'desk', agents: [{ name: 'desk', calls: [] }] });
    await expectBlock('ERR_NETWORK', () => network({ front: 'desk', agents: [{ name: 'desk', calls: ['missing'] }] }));
    return 'Missing reference rejected';
  });
  await run('Composition cycle', async () => {
    await step({ path: ['A'], next: 'B', steps: 1, maxSteps: 4 });
    await expectBlock('ERR_CYCLE', () => step({ path: ['A', 'B'], next: 'A', steps: 2, maxSteps: 4 }));
    return 'A → B → A stopped';
  });
  await run('Step budget', async () => {
    await expectBlock('ERR_STEP_BUDGET', () => step({ path: ['A'], next: 'B', steps: 3, maxSteps: 3 }));
    return 'Fourth step blocked';
  });
  await run('Peer origin', async () => {
    let contacted = false;
    await expectBlock('ERR_URL_DENIED', () => fetchPublic('https://denied.example/network', {
      allowedUrls: ['https://rooms.example/network'], fetchImpl: () => { contacted = true; }
    }));
    check(!contacted);
    return 'Denied before contact';
  });
  await run('Consent length', async () => {
    const full = 'a'.repeat(140);
    check(await consent(full) === full);
    await expectBlock('ERR_CONSENT_LENGTH', () => consent(full + '!'));
    return '141 characters rejected intact';
  });
  await run('Stalled public fetch', async () => {
    let signal;
    await expectBlock('TimeoutError', () => fetchPublic('https://rooms.example/network', {
      timeoutMs: 20, fetchImpl: (_, options) => {
        signal = options.signal;
        return new Promise(() => {});
      }
    }));
    check(signal?.aborted);
    return 'Deadline aborted request';
  });
  const passed = rows.filter(r => r.pass).length;
  return { ok: passed === rows.length, passed, failed: rows.length - passed, rows };
}
