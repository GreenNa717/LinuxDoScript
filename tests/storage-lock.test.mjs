import test from 'node:test';
import assert from 'node:assert/strict';

import { createLockManager } from '../src/lock.js';
import { CONFIG, KEY_LOCK, KEY_SKIPPED, KEY_STATE, KEY_VISITED } from '../src/meta.js';
import { createSafeStorage, createStore, loadJson, normalizeStateObject, saveJson } from '../src/storage.js';

function createMemoryWindow({ throwOnSet = false } = {}) {
  const data = new Map();
  const localStorage = {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => {
      if (throwOnSet && k !== '__ld_auto_reader_probe__') {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      data.set(k, String(v));
    },
    removeItem: (k) => { data.delete(k); },
  };
  return { localStorage, sessionStorage: localStorage, data };
}

test('saveJson catches QuotaExceededError and returns false without throwing', () => {
  const win = createMemoryWindow({ throwOnSet: true });
  const storage = createSafeStorage(win);
  const ok = saveJson(storage, KEY_STATE, { totalViewed: 10 });
  assert.equal(ok, false);
  // Memory fallback applies when backing throws
  assert.equal(storage.getItem(KEY_STATE), null);
});

test('createSafeStorage.getItem does not return stale memory values after backing removeItem', () => {
  const win = createMemoryWindow();
  const storageA = createSafeStorage(win);
  const storageB = createSafeStorage(win);

  saveJson(storageA, KEY_LOCK, { tabId: 'tab-a', expiresAt: Date.now() + 10000 });
  assert.deepEqual(loadJson(storageA, KEY_LOCK, null)?.tabId, 'tab-a');

  // Another tab deletes the key in shared localStorage
  storageB.removeItem(KEY_LOCK);
  assert.equal(storageA.getItem(KEY_LOCK), null);
  assert.equal(loadJson(storageA, KEY_LOCK, null), null);
});

test('normalizeStateObject clamps bounds and sanitizes malformed fields', () => {
  const normalized = normalizeStateObject(
    {
      running: 'yes',
      listMode: '/invalid',
      deepRead: 1,
      listPathIndex: -5,
      reviewWaitMs: 999999,
      theme: 'purple',
      listUrl: 'https://evil.test/new',
      logs: ['a', 123, 'b'],
    },
    (url) => url.startsWith('https://linux.do/'),
  );
  assert.equal(normalized.running, false);
  assert.equal(normalized.listMode, CONFIG.defaultListMode);
  assert.equal(normalized.deepRead, false);
  assert.equal(normalized.listPathIndex, 0);
  assert.equal(normalized.reviewWaitMs, CONFIG.maxReviewWaitMs);
  assert.equal(normalized.theme, 'dark');
  assert.equal(normalized.listUrl, '');
  assert.deepEqual(normalized.logs, ['a', 'b']);
});

test('store LRU evicts oldest visited topic beyond maxVisited and refreshes re-visited', () => {
  const win = createMemoryWindow();
  const storage = createSafeStorage(win);
  const store = createStore({ storage, isValidListUrl: () => true });

  for (let i = 1; i <= CONFIG.maxVisited + 2; i += 1) {
    store.rememberVisited(String(i));
  }
  assert.equal(store.visited.size, CONFIG.maxVisited);
  assert.equal(store.visited.has('1'), false);
  assert.equal(store.visited.has('2'), false);
  assert.equal(store.visited.has('3'), true);

  store.rememberVisited('3');
  store.rememberVisited('9999');
  assert.equal(store.visited.has('3'), true);
  assert.equal(store.visited.has('4'), false);
});

test('store reloadFromStorage pulls updates written by another tab', () => {
  const win = createMemoryWindow();
  const storageA = createSafeStorage(win);
  const storageB = createSafeStorage(win);
  const storeA = createStore({ storage: storageA, isValidListUrl: () => true });
  const storeB = createStore({ storage: storageB, isValidListUrl: () => true });

  storeA.state.totalViewed = 42;
  storeA.state.logs.push('10:00:00 A viewed');
  storeA.saveState();
  storeA.rememberVisited('777');
  storeA.rememberSkipped('888');

  assert.equal(storeB.state.totalViewed, 0);
  assert.equal(storeB.visited.has('777'), false);

  storeB.reloadFromStorage();
  assert.equal(storeB.state.totalViewed, 42);
  assert.equal(storeB.visited.has('777'), true);
  assert.equal(storeB.isTopicSkipped('888'), true);
  assert.deepEqual(storeB.state.logs, ['10:00:00 A viewed']);
});

test('skippedTopics expires automatically after TTL', () => {
  const win = createMemoryWindow();
  win.data.set(KEY_SKIPPED, JSON.stringify({ '101': Date.now() - 1000, '102': Date.now() + 60000 }));
  const storage = createSafeStorage(win);
  const store = createStore({ storage, isValidListUrl: () => true });

  assert.equal(store.isTopicSkipped('101'), false);
  assert.equal(store.isTopicSkipped('102'), true);
});

test('createLockManager detects lock loss in localStorage fallback mode', async () => {
  const win = createMemoryWindow();
  const storage = createSafeStorage(win);
  const lockA = createLockManager({
    storage,
    tabId: 'tab-a',
    lockKey: KEY_LOCK,
    resourceName: 'res',
    ttlMs: 10000,
    nav: {},
  });
  const lockB = createLockManager({
    storage,
    tabId: 'tab-b',
    lockKey: KEY_LOCK,
    resourceName: 'res',
    ttlMs: 10000,
    nav: {},
  });

  assert.equal(await lockA.tryAcquire(), true);
  assert.equal(await lockB.tryAcquire(), false);
  assert.equal(lockA.renewIfOwned(), true);

  // Simulate another tab forcefully taking over the lock
  saveJson(storage, KEY_LOCK, { tabId: 'tab-c', expiresAt: Date.now() + 10000 });
  assert.equal(lockA.renewIfOwned(), false);
  assert.equal(lockA.isOwned(), false);
  lockA.release();
});

test('createLockManager uses Web Locks API exclusively when available', async () => {
  const win = createMemoryWindow();
  const storage = createSafeStorage(win);
  const held = new Set();

  const mockNav = {
    locks: {
      async request(name, opts, cb) {
        if (opts && opts.ifAvailable && held.has(name)) {
          return cb(null);
        }
        held.add(name);
        try {
          return await cb({ name });
        } finally {
          held.delete(name);
        }
      },
    },
  };

  const lockA = createLockManager({
    storage,
    tabId: 'tab-a',
    lockKey: KEY_LOCK,
    resourceName: 'ld-lock',
    ttlMs: 10000,
    nav: mockNav,
  });
  const lockB = createLockManager({
    storage,
    tabId: 'tab-b',
    lockKey: KEY_LOCK,
    resourceName: 'ld-lock',
    ttlMs: 10000,
    nav: mockNav,
  });

  assert.equal(await lockA.tryAcquire(), true);
  assert.equal(await lockB.tryAcquire(), false);
  assert.equal(lockA.renewIfOwned(), true);

  lockA.release();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(await lockB.tryAcquire(), true);
  lockB.release();
});
