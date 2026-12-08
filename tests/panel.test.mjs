import test from 'node:test';
import assert from 'node:assert/strict';

import { createPanelController } from '../src/panel.js';
import { createSafeStorage, createStore } from '../src/storage.js';

function createMockNode(tagName = 'DIV') {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  let html = '';

  const node = {
    tagName,
    id: '',
    textContent: '',
    value: '',
    checked: false,
    hidden: false,
    disabled: false,
    parentNode: null,
    style: {},
    set innerHTML(val) {
      html = String(val);
    },
    get innerHTML() {
      return html;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    appendChild(child) {
      child.parentNode = node;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      child.parentNode = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, evt = {}) {
      for (const fn of [...(listeners.get(type) || [])]) {
        fn({ preventDefault() {}, ...evt });
      }
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
    getBoundingClientRect: () => ({ left: 100, top: 100, width: 320, height: 400 }),
    closest: () => null,
  };
  return node;
}

function createPanelHarness() {
  const store = createStore({ storage: createSafeStorage(null), isValidListUrl: () => true });
  const updater = {
    getUiState: () => ({ checkingUpdate: false, updateFeedback: null, availableUpdate: null }),
    checkForUpdates: async () => {},
    applyUpdate: () => {},
    dismissUpdate: () => {},
  };

  const roles = new Map();
  for (const r of [
    'toggle', 'reset', 'status', 'logs', 'total-viewed', 'visited-count',
    'wait-input', 'wait-hint', 'list-mode', 'deep-read', 'theme', 'collapse',
    'check-update', 'version-label', 'update-banner', 'update-text',
    'update-apply', 'update-dismiss', 'panel-body',
  ]) {
    roles.set(r, createMockNode(r === 'wait-input' || r === 'deep-read' ? 'INPUT' : 'DIV'));
  }
  const headerEl = createMockNode('DIV');
  let shadowMarkup = '';

  const winListeners = new Map();
  const mockWin = {
    innerWidth: 1280,
    innerHeight: 800,
    requestAnimationFrame: (cb) => cb(),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(type, evt = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) {
        fn({ preventDefault() {}, ...evt });
      }
    },
    listenerCount(type) {
      return (winListeners.get(type) || []).length;
    },
  };

  const docEl = createMockNode('HTML');
  const mockDoc = {
    documentElement: docEl,
    getElementById: () => null,
    createElement(tag) {
      const el = createMockNode(tag.toUpperCase());
      el.attachShadow = () => ({
        set innerHTML(val) { shadowMarkup = String(val); },
        get innerHTML() { return shadowMarkup; },
        querySelector(sel) {
          if (sel === '.header') return headerEl;
          const m = sel.match(/\[data-role="([^"]+)"\]/);
          return m ? roles.get(m[1]) || null : null;
        },
      });
      return el;
    },
  };

  let active = false;
  const panelCtrl = createPanelController({
    store,
    updater,
    getCurrentVersion: () => '2.0.2',
    onStart: () => { active = true; },
    onStop: () => { active = false; },
    onReset: () => {},
    onSetListMode: () => {},
    onSetDeepRead: () => {},
    onSetReviewWaitMs: (val) => {
      if (val === '0') panelCtrl.syncUi();
    },
    onToggleTheme: () => {},
    getStandbyByLock: () => false,
    getIsTabActive: () => active,
    doc: mockDoc,
    win: mockWin,
  });

  return {
    panelCtrl,
    store,
    roles,
    headerEl,
    mockWin,
    getShadowMarkup: () => shadowMarkup,
  };
}

test('panel styles place font shorthand before line-height and font-weight overrides', () => {
  const h = createPanelHarness();
  assert.equal(h.panelCtrl.mount(), true);
  const css = h.getShadowMarkup();

  assert.doesNotMatch(css, /line-height:\s*1\.2;\s*font:\s*inherit;/);
  assert.doesNotMatch(css, /font-weight:\s*700;\s*font:\s*inherit;/);
  assert.match(css, /\.action-btn\s*\{[\s\S]*?font:\s*inherit;[\s\S]*?font-weight:\s*700;/);
  h.panelCtrl.unmount();
});

test('panel drag attaches pointermove/up/cancel only on window (no double-firing) and unmount removes them', () => {
  const h = createPanelHarness();
  h.panelCtrl.mount();

  assert.equal(h.headerEl.listenerCount('pointermove'), 0);
  assert.equal(h.headerEl.listenerCount('pointerup'), 0);
  assert.equal(h.mockWin.listenerCount('pointermove'), 1);
  assert.equal(h.mockWin.listenerCount('pointerup'), 1);
  assert.equal(h.mockWin.listenerCount('resize'), 1);

  let setLeftCount = 0;
  const host = h.panelCtrl.getHost();
  const origStyle = host.style;
  host.style = new Proxy(origStyle, {
    set(target, prop, value) {
      if (prop === 'left') setLeftCount += 1;
      target[prop] = value;
      return true;
    },
  });

  h.headerEl.dispatch('pointerdown', { button: 0, pointerId: 1, clientX: 120, clientY: 120 });
  setLeftCount = 0;
  h.mockWin.dispatch('pointermove', { pointerId: 1, clientX: 160, clientY: 140 });
  assert.equal(setLeftCount, 1);

  h.mockWin.dispatch('pointerup', { pointerId: 1 });
  h.panelCtrl.unmount();

  assert.equal(h.mockWin.listenerCount('pointermove'), 0);
  assert.equal(h.mockWin.listenerCount('pointerup'), 0);
  assert.equal(h.mockWin.listenerCount('resize'), 0);
  assert.equal(h.panelCtrl.getHost(), null);
});

test('panel snaps wait input back when invalid value leaves reviewWaitMs unchanged', () => {
  const h = createPanelHarness();
  h.panelCtrl.mount();
  const waitInput = h.roles.get('wait-input');
  waitInput.value = '0';
  waitInput.dispatch('change');
  assert.equal(waitInput.value, '5');
  h.panelCtrl.unmount();
});
