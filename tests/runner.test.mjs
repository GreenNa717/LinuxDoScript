import test from 'node:test';
import assert from 'node:assert/strict';

import { KEY_STATE } from '../src/meta.js';
import { createRunnerController } from '../src/runner.js';
import { createSafeStorage, createStore, saveJson } from '../src/storage.js';

function createEventHub() {
  const listeners = new Map();
  return {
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
    dispatchEvent(evt) {
      for (const fn of [...(listeners.get(evt.type) || [])]) {
        fn(evt);
      }
    },
  };
}

function createHarness({ lockOwnedByOther = false } = {}) {
  const winHub = createEventHub();
  const docHub = createEventHub();
  const sessionData = new Map();
  const localData = new Map();

  const localStorage = {
    getItem: (k) => (localData.has(k) ? localData.get(k) : null),
    setItem: (k, v) => { localData.set(k, String(v)); },
    removeItem: (k) => { localData.delete(k); },
  };
  const sessionStorage = {
    getItem: (k) => (sessionData.has(k) ? sessionData.get(k) : null),
    setItem: (k, v) => { sessionData.set(k, String(v)); },
    removeItem: (k) => { sessionData.delete(k); },
  };

  const mockDoc = {
    readyState: 'complete',
    visibilityState: 'visible',
    addEventListener: docHub.addEventListener,
    removeEventListener: docHub.removeEventListener,
    dispatchEvent: docHub.dispatchEvent,
    querySelector: () => ({}),
    querySelectorAll: () => [],
  };

  const mockLoc = { href: 'https://linux.do/unseen', origin: 'https://linux.do', pathname: '/unseen' };
  const mockWin = {
    location: mockLoc,
    document: mockDoc,
    localStorage,
    sessionStorage,
    history: { pushState() {}, replaceState() {} },
    addEventListener: winHub.addEventListener,
    removeEventListener: winHub.removeEventListener,
    dispatchEvent: winHub.dispatchEvent,
  };

  const storage = createSafeStorage(mockWin);
  const store = createStore({ storage, isValidListUrl: (u) => u.startsWith('https://linux.do/') });

  let syncCalls = 0;
  let renderedLogs = 0;
  let lastStatus = '';
  const mockPanelCtrl = {
    mount: () => true,
    unmount: () => {},
    syncUi: () => { syncCalls += 1; },
    updateStatus: (t) => { lastStatus = t; store.state.statusText = t; },
    renderLogs: () => { renderedLogs += 1; },
    applyTheme: () => {},
  };

  const mockNavigatorCtrl = {
    goToList: async () => true,
    openNextTopic: async () => false,
    inspectCurrentTopic: async () => true,
  };

  const mockLockManager = {
    tryAcquire: async () => !lockOwnedByOther,
    renewIfOwned: () => !lockOwnedByOther,
    release: () => {},
    isOwned: () => !lockOwnedByOther,
  };

  const controller = createRunnerController(mockWin, {
    win: mockWin,
    doc: mockDoc,
    loc: mockLoc,
    storage,
    store,
    lockManager: mockLockManager,
    panelCtrl: mockPanelCtrl,
    navigatorCtrl: mockNavigatorCtrl,
  });

  return {
    controller,
    store,
    storage,
    mockWin,
    mockDoc,
    getSyncCalls: () => syncCalls,
    getRenderedLogs: () => renderedLogs,
    getLastStatus: () => lastStatus,
  };
}

test('runner.start acquires lock before mutating shared state and does not clobber active controller state', async () => {
  const h = createHarness({ lockOwnedByOther: true });
  h.controller.init();

  // Tab A previously persisted live state to shared storage
  saveJson(h.storage, KEY_STATE, {
    running: true,
    cooldownUntil: 1999999999000,
    cooldownReason: '检测到请求频率受限（429）',
    consecutiveFailures: 4,
    lastCountedTopicId: '8888',
    totalViewed: 25,
    reviewWaitMs: 5000,
  });

  await h.controller.start();

  const saved = JSON.parse(h.storage.getItem(KEY_STATE));
  assert.equal(saved.cooldownUntil, 1999999999000);
  assert.equal(saved.consecutiveFailures, 4);
  assert.equal(saved.lastCountedTopicId, '8888');
  assert.equal(h.controller.getFlags().standbyByLock, true);
  assert.match(h.getLastStatus(), /待命中/);
  h.controller.destroy();
});

test('runner clears navigationInFlight on pageshow bfcache restore even when URL is unchanged', () => {
  const h = createHarness({ lockOwnedByOther: false });
  h.controller.init();

  // Simulate unloading into bfcache (same URL on return)
  h.mockWin.dispatchEvent({ type: 'pagehide' });
  assert.equal(h.controller.getFlags().navigationInFlight, true);

  h.mockWin.dispatchEvent({ type: 'pageshow', persisted: true });
  assert.equal(h.controller.getFlags().navigationInFlight, false);
  h.controller.destroy();
});

test('runner.setReviewWaitMs still calls syncUi when clamped/invalid input equals existing value', () => {
  const h = createHarness();
  h.controller.init();
  h.store.state.reviewWaitMs = 1000;
  const beforeSync = h.getSyncCalls();

  h.controller.setReviewWaitMs('0');
  assert.equal(h.store.state.reviewWaitMs, 1000);
  assert.equal(h.getSyncCalls(), beforeSync + 1);

  h.controller.setReviewWaitMs('not-a-number');
  assert.equal(h.store.state.reviewWaitMs, 1000);
  assert.equal(h.getSyncCalls(), beforeSync + 2);
  h.controller.destroy();
});

test('store.reloadFromStorage preserves unflushed pending logs added via appendLog', () => {
  const h = createHarness();
  h.store.appendLog('09:00:01 buffered local log');
  // Simulate external storage write lacking the recent 1.2s buffered log
  saveJson(h.storage, KEY_STATE, {
    running: true,
    totalViewed: 10,
    logs: ['08:59:59 remote log'],
  });

  h.store.reloadFromStorage();
  assert.equal(h.store.state.totalViewed, 10);
  assert.deepEqual(h.store.state.logs, ['08:59:59 remote log', '09:00:01 buffered local log']);
  h.controller.destroy();
});
