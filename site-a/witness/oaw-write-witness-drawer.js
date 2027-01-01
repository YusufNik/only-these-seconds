// SPDX-License-Identifier: Apache-2.0
import { redactSecrets, tamperOneByte } from './oaw-write-witness.mjs';

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = redactSecrets(text);
  return node;
}
function button(label, handle, cls) {
  const node = el('button', cls, label);
  node.type = 'button';
  node.addEventListener('click', handle);
  return node;
}
function shelf(label, value, cls) {
  const box = el('div', 'metric');
  box.append(el('dt', '', label), el('dd', cls, value));
  return box;
}
function summary(value) {
  if (Array.isArray(value)) return value.length;
  if (Number.isSafeInteger(value)) return value;
  return '–';
}
function renderStrip(strip, snapshot, options) {
  const entries = [...snapshot.observations].reverse();
  const latest = key => entries.find(e => e[key] !== undefined)?.[key];
  const boundary = entries.find(e => e.sly_data || e.slyDataAllowedOutbound || e.slyDataBlockedOutbound);
  const allowed = boundary?.sly_data?.allowed ?? boundary?.slyDataAllowedOutbound;
  const blocked = boundary?.sly_data?.blocked ?? boundary?.slyDataBlockedOutbound;
  const origins = [...new Set(entries.flatMap(e => {
    if (e.contacted === false || e.kind === 'consent_declined' || e.consent === 'denied') return [];
    try {
      const url = new URL(e.contactedOrigin ?? e.origin);
      return ['https:', 'http:'].includes(url.protocol) ? [url.origin] : [];
    } catch { return []; }
  }))];
  const key = latest('keyStatus');
  const keyLabel = key && !['none', 'absent', 'off'].includes(key) ? '•••• Redacted' : 'No key reported';
  strip.replaceChildren(
    shelf('AI provider', latest('activeRouter') ?? latest('router') ?? options.routerLabel ?? 'Unreported'),
    shelf('Access key', keyLabel, 'key'),
    shelf('Sites contacted', origins.join(' · ') || 'None reported'),
    shelf('Private fields', summary(allowed) + ' allowed · ' + summary(blocked) + ' blocked'),
    shelf('Sent | Saved | Duplicates', [snapshot.dispatches, snapshot.saved, snapshot.duplicates].join('  |  '), 'totals')
  );
}
function download(bundle) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }));
  const link = el('a');
  link.href = url;
  link.download = 'witness-' + bundle.chainId + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const tabs = ['Deliveries & Locks', 'Crash & Safety Tests (11)', 'Privacy & Contact Log'];
const eventNames = {
  security_guard: 'Partner checks are ready',
  consent_declined: 'Permission declined',
  peer_read_cleared: 'Studio edits checked',
  peer_read_error: 'Studio check incomplete',
  package_sealed: 'Edits sealed',
  partner_consent_card: 'Permission requested'
};
const checkNames = {
  'Clean Adopter': 'Normal delivery', 'Broken Control': 'A site that saves twice',
  'Composition cycle': 'Circular requests', 'Step budget': 'Too many steps',
  'Peer origin': 'Unapproved site', 'Stalled public fetch': 'Slow connection'
};
const checkDetails = {
  '1 dispatch · 1 saved · 0 dupes': 'Sent once · Saved once · No duplicates',
  'Unknown → checked → committed': 'Save confirmed after reload',
  'Second dispatch blocked': 'Second send blocked',
  '2 mutations — CAUGHT!': 'Duplicate save detected',
  'Altered digest rejected': 'Changed file rejected'
};
export class OawWriteWitness extends (globalThis.HTMLElement ?? class {}) {
  #witness;
  #options = {};
  #unsubscribe;
  #root;
  #toggle;
  #region;
  #counter;
  #strip;
  #tabs = [];
  #panels = [];
  #notice;
  #busy = new Set();

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: 'open' });
    const style = el('link');
    style.rel = 'stylesheet';
    style.href = new URL('./oaw-write-witness.css', import.meta.url).href;
    const frame = el('section', 'frame');
    const title = el('span', 'title', 'Delivery history');
    title.id = 'label';
    this.#toggle = button('', () => this.#expand(this.#region.hidden), 'toggle');
    this.#toggle.setAttribute('aria-controls', 'drawer');
    this.#counter = el('span', 'counter');
    const glyph = el('span', 'glyph', '≋');
    const arrow = el('span', 'arrow', '⌄');
    for (const icon of [glyph, arrow]) icon.setAttribute('aria-hidden', 'true');
    this.#toggle.append(glyph, title, this.#counter, arrow);
    this.#region = el('div', 'body');
    this.#region.id = 'drawer';
    this.#region.setAttribute('role', 'region');
    this.#region.setAttribute('aria-labelledby', 'label');
    this.#strip = el('dl', 'strip');
    this.#notice = el('p', 'notice');
    this.#notice.setAttribute('role', 'status');
    const nav = el('div', 'tabs');
    nav.setAttribute('role', 'tablist');
    nav.setAttribute('aria-label', 'Witness views');
    this.#region.append(this.#strip, nav, this.#notice);
    tabs.forEach((label, index) => {
      const tab = button(label, () => this.#select(index));
      const panel = el('div', 'panel');
      tab.id = 'tab-' + index;
      panel.id = 'panel-' + index;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      panel.tabIndex = 0;
      tab.addEventListener('keydown', event => {
        const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length,
          Home: 0, End: tabs.length - 1 }[event.key];
        if (typeof next === 'number') {
          event.preventDefault();
          this.#select(next);
          this.#tabs[next].focus();
        }
      });
      nav.append(tab);
      this.#tabs.push(tab);
      this.#panels.push(panel);
      this.#region.append(panel);
    });
    this.#region.addEventListener('keydown', e => {
      if (e.key === 'Escape') { this.#expand(false); this.#toggle.focus(); }
    });
    frame.append(this.#toggle, this.#region);
    this.#root.append(style, frame);
    this.#select(0);
    this.#expand(false);
    this.#setupDeck();
  }

  #expand(open) {
    this.#region.hidden = !open;
    this.#toggle.setAttribute('aria-expanded', String(open));
  }
  #select(index) {
    this.#tabs.forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      this.#panels[i].hidden = i !== index;
    });
    this.#say('');
  }
  #say(text, bad = false) {
    this.#notice.classList.toggle('bad', bad);
    this.#notice.textContent = redactSecrets(text);
  }
  attach(witness, options = {}) {
    this.disconnectedCallback();
    this.#witness = witness;
    this.#options = options;
    this.#expand(options.expanded ?? this.hasAttribute('open'));
    if (this.isConnected) this.connectedCallback();
    return this;
  }
  connectedCallback() {
    if (this.#witness && !this.#unsubscribe) this.#unsubscribe = this.#witness.subscribe(s => this.#render(s));
  }
  disconnectedCallback() {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }
  #render(snapshot) {
    renderStrip(this.#strip, snapshot, this.#options);
    const count = snapshot.locks.length;
    this.#counter.textContent = count + (count === 1 ? ' lock' : ' locks') + ' · ' + snapshot.saved + ' saved';
    this.#counter.classList.toggle('warn', count > 0);
    const [intents, , stream] = this.#panels;
    const focus = this.#root.activeElement?.dataset.action;
    intents.replaceChildren(...snapshot.intents.map(intent => this.#card(intent)));
    if (focus) {
      const target = [...intents.querySelectorAll('button')].find(b => b.dataset.action === focus);
      (target ?? intents).focus({ preventScroll: true });
    }
    if (!snapshot.intents.length) intents.append(el('p', 'empty', 'No deliveries yet. Your first delivery will appear here.'));
    const entries = [...snapshot.observations].reverse().map(({ time, type, kind, ...details }) => {
      const row = el('article', 'entry');
      const event = type ?? kind ?? 'Activity';
      row.append(el('time', '', new Date(time).toLocaleTimeString()),
        el('strong', '', eventNames[event] ?? String(event).replaceAll('_', ' ')));
      const contact = details.contacted === false ? 'No site contacted' : details.contactedOrigin ?? details.origin;
      const info = [contact];
      if (details.consent) info.push('Permission ' + details.consent);
      if (details.sly_data) info.push(summary(details.sly_data.blocked) + ' private fields blocked');
      const description = info.filter(Boolean).join(' · ');
      if (description) row.append(el('p', 'resource', description));
      else row.append(el('pre', '', JSON.stringify(details, null, 2)));
      return row;
    });
    stream.replaceChildren(...entries);
    if (!entries.length) stream.append(el('p', 'empty', 'No activity yet.'));
  }
  #card(intent) {
    const card = el('article', 'card');
    const title = el('div', 'line');
    const label = { unknown: 'Reply missing · Locked', committed: 'Saved', refused: 'Declined',
      prepared: 'Ready for review', dispatching: 'Sending', cancelled: 'Cancelled' }[intent.state] ?? intent.state;
    const action = intent.action === 'accept_cleared_edition' ? 'Deliver cleared audio' : intent.action.replaceAll('_', ' ');
    title.append(el('strong', '', action), el('span', 'badge ' + intent.state, label));
    const controls = el('div', 'actions');
    const add = (text, action, primary) => {
      const b = button(text, () => this.#act(intent, action, b), primary ? 'primary' : '');
      b.dataset.action = intent.intentId + '/' + action;
      b.disabled = this.#busy.has(b.dataset.action);
      controls.append(b);
    };
    if (intent.state === 'unknown') add('Check Status', 'status', true);
    add('Verify Receipt', 'verify');
    add('Test a Changed File', 'tamper');
    add('Download Proof', 'export');
    const reference = el('details');
    reference.append(el('summary', '', 'Delivery reference'), el('code', '', intent.intentId));
    card.append(title, el('p', 'resource', intent.owner + ' / ' + intent.resourceRef), reference, controls);
    return card;
  }
  async #act(intent, action, b) {
    const witness = this.#witness;
    b.disabled = true;
    this.#busy.add(b.dataset.action);
    try {
      if (action === 'status') {
        const r = await (this.#options.onReconcile ?? witness.reconcile)(intent.intentId);
        this.#say(r.state === 'unknown' ? 'No verified reply. The attempt is still locked.' :
          r.state === 'committed' ? 'The site confirmed the save.' : 'The site declined the delivery.', r.state === 'unknown');
        return;
      }
      const proof = await witness.exportProof(intent.intentId);
      if (action === 'export') {
        await (this.#options.onExport ?? download)(proof);
        this.#say('Proof downloaded.');
        return;
      }
      const opts = { trustedHead: intent.head };
      if (this.#options.publicKeyJwk) opts.publicKeyJwk = this.#options.publicKeyJwk;
      const result = await witness.verifyProof(proof, opts);
      if (!result.ok) return this.#say('Receipt check failed. ' + result.code, true);
      if (action === 'tamper') {
        const altered = await witness.verifyProof(tamperOneByte(proof), opts);
        return this.#say(altered.ok ? 'The change went undetected.' : 'A one-byte change was detected. The original is intact.', altered.ok);
      }
      this.#say(result.pinned ? 'Receipt and trusted signature verified.' :
        result.ownerVerified ? 'Receipt and signature verified. The signing key has not been independently confirmed.' : 'Records match. No verified signature yet.');
    } catch { this.#say('Could not complete that check. Refresh the page and try again.', true); }
    finally {
      this.#busy.delete(b.dataset.action);
      b.disabled = false;
      for (const other of this.#panels[0].querySelectorAll('button')) {
        if (other.dataset.action === b.dataset.action) other.disabled = false;
      }
    }
  }
  #setupDeck() {
    const panel = this.#panels[1];
    const list = el('ol', 'results');
    const progress = el('span', 'progress');
    progress.setAttribute('role', 'status');
    const run = button('Run All 11 Safety Checks', async () => {
      run.disabled = true;
      list.replaceChildren();
      progress.textContent = 'Running…';
      try {
        const result = await this.#witness.runFaultDeck({
          ...this.#options.adapters,
          onRow({ name, pass, detail }) {
            const row = el('li', 'line');
            row.append(el('span', 'badge ' + (pass ? 'committed' : 'bad'), pass ? 'PASS' : 'FAIL'),
              el('strong', '', checkNames[name] ?? name), el('span', 'detail', checkDetails[detail] ?? detail));
            list.append(row);
            progress.textContent = list.childElementCount + ' checked';
          }
        });
        progress.textContent = result.passed + ' passed · ' + result.failed + ' failed';
      } catch { progress.textContent = 'Checks interrupted.'; }
      finally { run.disabled = false; }
    }, 'primary');
    const line = el('div', 'line');
    line.append(run, progress);
    panel.append(line, el('p', 'hint', 'These checks run locally. They won’t contact another site or save a delivery.'), list);
  }
}

export function defineDrawer(registry = globalThis.customElements) {
  if (!registry) return;
  if (!registry.get('oaw-write-witness')) registry.define('oaw-write-witness', OawWriteWitness);
  return registry.get('oaw-write-witness');
}
defineDrawer();
