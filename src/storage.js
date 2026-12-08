import { CONFIG, KEY_SKIPPED, KEY_STATE, KEY_VISITED } from './meta.js';
import { clamp } from './utils.js';

export function createSafeStorage(win = typeof window !== 'undefined' ? window : null) {
  const memory = new Map();
  let backing = null;

  if (win) {
    for (const candidate of [win.localStorage, win.sessionStorage]) {
      if (!candidate) continue;
      try {
        const probe = '__ld_auto_reader_probe__';
        candidate.setItem(probe, '1');
        candidate.removeItem(probe);
        backing = candidate;
        break;
      } catch {
        continue;
      }
    }
  }

  return {
    getItem(key) {
      if (backing) {
        try {
          const val = backing.getItem(key);
          if (val === null) {
            memory.delete(key);
          } else {
            memory.set(key, val);
          }
          return val;
        } catch {
          // 仅在底层存储不可用或抛异常时降级到内存缓存
        }
      }
      return memory.has(key) ? memory.get(key) : null;
    },
    setItem(key, value) {
      const str = String(value);
      memory.set(key, str);
      if (backing) {
        try {
          backing.setItem(key, str);
          return true;
        } catch {
          return false;
        }
      }
      return true;
    },
    removeItem(key) {
      memory.delete(key);
      if (backing) {
        try {
          backing.removeItem(key);
        } catch {
          // 忽略删除异常
        }
      }
    },
  };
}

export function loadJson(storage, key, fallback) {
  try {
    const raw = storage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function saveJson(storage, key, value) {
  try {
    return storage.setItem(key, JSON.stringify(value)) !== false;
  } catch {
    return false;
  }
}

export function createDefaultState() {
  return {
    running: false,
    listMode: CONFIG.defaultListMode,
    deepRead: false,
    listPathIndex: 0,
    listSweepTriedCount: 0,
    listUrl: '',
    pendingTopicId: '',
    lastCountedTopicId: '',
    sameTopicRepeatCount: 0,
    totalViewed: 0,
    reviewWaitMs: CONFIG.defaultReviewWaitMs,
    theme: 'dark',
    collapsed: false,
    panelPosition: null,
    consecutiveFailures: 0,
    spaCycles: 0,
    topicsSinceRest: 0,
    cooldownUntil: 0,
    cooldownReason: '',
    waitingGateReason: '',
    lastUpdateCheckAt: 0,
    ignoredUpdateVersion: '',
    statusText: '',
    lastStopReason: '',
    logs: [],
  };
}

export function isValidPanelPosition(position) {
  return Boolean(
    position
      && typeof position.left === 'number'
      && typeof position.top === 'number'
      && Number.isFinite(position.left)
      && Number.isFinite(position.top),
  );
}

export function normalizeStateObject(target, isValidListUrl) {
  if (!target || typeof target !== 'object') return createDefaultState();
  if (typeof target.running !== 'boolean') target.running = false;
  const validModes = ['auto', ...CONFIG.listPaths];
  if (!validModes.includes(target.listMode)) target.listMode = CONFIG.defaultListMode;
  if (typeof target.deepRead !== 'boolean') target.deepRead = false;
  if (typeof target.collapsed !== 'boolean') target.collapsed = false;
  if (!['dark', 'light'].includes(target.theme)) target.theme = 'dark';

  const ensureNonNegInt = (key) => {
    const value = target[key];
    target[key] = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
  };
  const ensureNonNegNum = (key) => {
    const value = target[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) target[key] = 0;
  };
  const ensureString = (key) => {
    if (typeof target[key] !== 'string') target[key] = '';
  };

  ensureNonNegInt('listPathIndex');
  target.listPathIndex %= CONFIG.autoListPaths.length;
  ensureNonNegInt('listSweepTriedCount');
  ensureNonNegInt('sameTopicRepeatCount');
  ensureNonNegInt('totalViewed');
  ensureNonNegNum('consecutiveFailures');
  ensureNonNegNum('spaCycles');
  ensureNonNegNum('topicsSinceRest');
  ensureNonNegNum('cooldownUntil');
  ensureNonNegNum('lastUpdateCheckAt');

  for (const key of [
    'listUrl',
    'pendingTopicId',
    'lastCountedTopicId',
    'cooldownReason',
    'waitingGateReason',
    'ignoredUpdateVersion',
    'statusText',
    'lastStopReason',
  ]) {
    ensureString(key);
  }
  if (target.listUrl && isValidListUrl && !isValidListUrl(target.listUrl)) {
    target.listUrl = '';
  }

  if (typeof target.reviewWaitMs !== 'number' || Number.isNaN(target.reviewWaitMs)) {
    target.reviewWaitMs = CONFIG.defaultReviewWaitMs;
  }
  target.reviewWaitMs = clamp(target.reviewWaitMs, CONFIG.minReviewWaitMs, CONFIG.maxReviewWaitMs);

  if (!isValidPanelPosition(target.panelPosition)) {
    target.panelPosition = null;
  } else {
    target.panelPosition = {
      left: Math.round(target.panelPosition.left),
      top: Math.round(target.panelPosition.top),
    };
  }

  if (!Array.isArray(target.logs)) {
    target.logs = [];
  } else {
    target.logs = target.logs.filter((entry) => typeof entry === 'string').slice(-CONFIG.maxLogs);
  }
  return target;
}

export function createStore({ storage, isValidListUrl }) {
  const state = normalizeStateObject(loadJson(storage, KEY_STATE, createDefaultState()), isValidListUrl);
  const visited = new Set(loadVisitedArray());
  const skippedTopics = loadSkippedMap();
  const failedTopicAttempts = new Map();
  let pendingLogs = [];
  let flushTimerId = null;

  function loadVisitedArray() {
    const raw = loadJson(storage, KEY_VISITED, []);
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => typeof item === 'string' && item.length > 0).slice(-CONFIG.maxVisited);
  }

  function loadSkippedMap() {
    const raw = loadJson(storage, KEY_SKIPPED, {});
    const now = Date.now();
    const clean = {};
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [id, until] of Object.entries(raw)) {
        if (typeof until === 'number' && Number.isFinite(until) && until > now) {
          clean[id] = until;
        }
      }
    }
    return clean;
  }

  function clearScheduledFlush() {
    if (flushTimerId !== null) {
      clearTimeout(flushTimerId);
      flushTimerId = null;
    }
  }

  function saveState() {
    clearScheduledFlush();
    pendingLogs = [];
    return saveJson(storage, KEY_STATE, state);
  }

  function scheduleStateFlush() {
    if (flushTimerId !== null) return;
    flushTimerId = setTimeout(() => {
      flushTimerId = null;
      pendingLogs = [];
      saveJson(storage, KEY_STATE, state);
    }, CONFIG.logFlushDelayMs);
  }

  function appendLog(entry) {
    state.logs.push(entry);
    while (state.logs.length > CONFIG.maxLogs) {
      state.logs.shift();
    }
    pendingLogs.push(entry);
    while (pendingLogs.length > CONFIG.maxLogs) {
      pendingLogs.shift();
    }
    scheduleStateFlush();
  }

  function reloadFromStorage() {
    clearScheduledFlush();
    const unsaved = pendingLogs.slice();
    pendingLogs = [];
    const latestState = normalizeStateObject(loadJson(storage, KEY_STATE, createDefaultState()), isValidListUrl);
    if (unsaved.length > 0) {
      latestState.logs = [...latestState.logs, ...unsaved].slice(-CONFIG.maxLogs);
    }
    Object.assign(state, latestState);

    visited.clear();
    for (const id of loadVisitedArray()) {
      visited.add(id);
    }

    for (const key of Object.keys(skippedTopics)) {
      delete skippedTopics[key];
    }
    Object.assign(skippedTopics, loadSkippedMap());
  }

  function rememberVisited(topicId) {
    visited.delete(topicId);
    visited.add(topicId);
    while (visited.size > CONFIG.maxVisited) {
      const oldest = visited.values().next().value;
      visited.delete(oldest);
    }
    saveJson(storage, KEY_VISITED, [...visited]);
  }

  function isTopicSkipped(topicId) {
    const until = skippedTopics[topicId];
    if (!until) return false;
    if (until <= Date.now()) {
      delete skippedTopics[topicId];
      saveJson(storage, KEY_SKIPPED, skippedTopics);
      return false;
    }
    return true;
  }

  function rememberSkipped(topicId) {
    skippedTopics[topicId] = Date.now() + CONFIG.skippedTtlMs;
    saveJson(storage, KEY_SKIPPED, skippedTopics);
  }

  function resetAll() {
    clearScheduledFlush();
    visited.clear();
    failedTopicAttempts.clear();
    for (const key of Object.keys(skippedTopics)) {
      delete skippedTopics[key];
    }
    state.listSweepTriedCount = 0;
    state.sameTopicRepeatCount = 0;
    state.pendingTopicId = '';
    state.listPathIndex = 0;
    state.listUrl = '';
    state.lastCountedTopicId = '';
    state.totalViewed = 0;
    state.consecutiveFailures = 0;
    state.spaCycles = 0;
    state.topicsSinceRest = 0;
    state.cooldownUntil = 0;
    state.cooldownReason = '';
    state.waitingGateReason = '';
    state.lastStopReason = '';
    state.logs = [];
    state.statusText = '已清空浏览记录和统计';
    saveJson(storage, KEY_VISITED, []);
    saveJson(storage, KEY_SKIPPED, {});
    saveState();
  }

  return {
    state,
    visited,
    skippedTopics,
    failedTopicAttempts,
    saveState,
    scheduleStateFlush,
    appendLog,
    clearScheduledFlush,
    reloadFromStorage,
    rememberVisited,
    isTopicSkipped,
    rememberSkipped,
    resetAll,
  };
}
