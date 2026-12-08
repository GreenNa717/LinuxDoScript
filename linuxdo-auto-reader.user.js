// ==UserScript==
// @name         Linux.do Auto Reader
// @namespace    https://linux.do/
// @version      1.9.2
// @description  全自动浏览 Linux.do 未读帖子，支持多列表智能轮换、长帖深读（连续懒加载下拉刷楼层）、跨标签页互斥、Cloudflare 人机验证自动识别与验证框架内点击（兼容 closed shadow root）、可恢复风控/限流自动冷却续跑、自适应阅读滚动、话题加载失败自动跳过、SPA 无刷新跳转、版本更新检测与数据看板。
// @match        https://linux.do/*
// @match        https://challenges.cloudflare.com/*
// @run-at       document-start
// @sandbox      raw
// @updateURL    https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js
// @downloadURL  https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js
// @connect      raw.githubusercontent.com
// @connect      github.com
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_info
// @grant        unsafeWindow
// ==/UserScript==

(function () {
  'use strict';

  const CONFIG = {
    // 默认智能轮换列表顺序，也可在看板中切换为单列表模式。
    autoListPaths: ['/unseen', '/new', '/unread'],
    listPaths: ['/unseen', '/new', '/unread', '/latest'],
    defaultListMode: 'auto',
    defaultReviewWaitMs: 5000,
    minReviewWaitMs: 1000,
    maxReviewWaitMs: 60000,
    waitJitterMinRatio: 0.85,
    waitJitterMaxRatio: 1.35,
    scrollIntervalMinMs: 550,
    scrollIntervalMaxMs: 1100,
    scrollPassesMin: 2,
    scrollPassesMax: 8,
    deepReadStepMinMs: 900,
    deepReadStepMaxMs: 1500,
    deepReadLoadWaitMs: 1800,
    deepReadMaxPasses: 80,
    deepReadMaxDurationMs: 180000,
    preClickMinMs: 800,
    preClickMaxMs: 2200,
    restEveryTopics: 15,
    restMinMs: 10000,
    restMaxMs: 20000,
    pageReadyTimeoutMs: 45000,
    topicReadyTimeoutMs: 25000,
    spaNavigateTimeoutMs: 2500,
    hiddenSpaNavigateTimeoutMs: 6000,
    emptyListRetryMinMs: 45000,
    emptyListRetryMaxMs: 75000,
    retryBaseDelayMs: 5000,
    retryMaxDelayMs: 60000,
    rateLimitCooldownMinMs: 180000,
    rateLimitCooldownMaxMs: 360000,
    recoveryCooldownMs: 180000,
    gateConfirmMs: 2500,
    gatePollIntervalMs: 5000,
    gateAutoClickMaxRounds: 48,
    gateAutoClickRoundIntervalMs: 2500,
    frameHelloIntervalMs: 2000,
    frameAuthTtlMs: 20000,
    frameClickRetryMs: 3000,
    frameClickMaxPerInput: 8,
    watchdogIntervalMs: 15000,
    lockTtlMs: 25000,
    maxConsecutiveFailures: 10,
    spaCyclesBeforeReload: 40,
    uiZIndex: 2147483647,
    maxVisited: 800,
    skippedTtlMs: 12 * 60 * 60 * 1000,
    maxLogs: 8,
    version: '1.9.2',
    updateCheckUrls: [
      'https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js',
      'https://github.com/GreenNa717/LinuxDoScript/raw/refs/heads/main/linuxdo-auto-reader.user.js',
    ],
    downloadUrl: 'https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js',
    updateCheckIntervalMs: 6 * 60 * 60 * 1000,
    updateCheckTimeoutMs: 10000,
    panelId: 'ld-auto-reader-panel',
    panelViewportGapPx: 8,
  };

  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  const KEY_STATE = 'ld-auto-reader-state';
  const KEY_VISITED = 'ld-auto-reader-visited';
  const KEY_SKIPPED = 'ld-auto-reader-skipped';
  const KEY_LOCK = 'ld-auto-reader-lock';
  const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const TOPIC_LINK_SELECTORS = [
    '#topic-list a.title[href*="/t/"]',
    '.topic-list a.title[href*="/t/"]',
    'tr.topic-list-item a.title[href*="/t/"]',
    'a.title.raw-link[href*="/t/"]',
  ];
  const TOPIC_POST_SELECTOR = '.topic-post, #post_1, .post-stream';
  const TOPIC_ERROR_SELECTOR = '.topic-error, .not-found-topic';
  const TOPIC_ERROR_TEXT_RE = /无法加载该话题|可能是由于连接问题|couldn't load that topic|unable to load/i;
  const SHOW_MORE_SELECTORS = [
    '.show-more.has-topics a',
    '.show-more.has-topics button',
    '.show-more.has-topics .alert.alert-info',
    '#list-area .show-more a',
    '#list-area .show-more button',
    '#list-area .show-more .alert.alert-info',
    '.list-container .show-more a',
    '.list-container .show-more button',
    'button.show-more',
  ];
  const NON_LIST_CONTAINER_SELECTOR = '.global-notice, [id*="global-notice"], .alert-global-notice, #banner, .banner-box, header, nav, footer';
  const CHALLENGE_SELECTORS = [
    '#challenge-running',
    '#challenge-form',
    '#cf-challenge-running',
    '.cf-browser-verification',
    'form[action*="__cf_chl_"]',
  ];
  const CHALLENGE_TITLE_RE = /just a moment|attention required|checking your browser|请稍候|安全检查/i;

  let isSubFrame = false;
  try {
    isSubFrame = pageWindow.top !== pageWindow;
  } catch {
    isSubFrame = true;
  }

  function getOriginHostname(origin) {
    try {
      return new URL(origin).hostname;
    } catch {
      return '';
    }
  }

  function isLinuxDoChallengeFrame() {
    if (location.hostname !== 'challenges.cloudflare.com' || !isSubFrame) {
      return false;
    }
    try {
      const ancestors = pageWindow.location && pageWindow.location.ancestorOrigins;
      if (ancestors && typeof ancestors.length === 'number' && ancestors.length > 0) {
        const topHost = getOriginHostname(ancestors[ancestors.length - 1]);
        if (topHost !== 'linux.do') return false;
        for (let i = 0; i < ancestors.length; i += 1) {
          const host = getOriginHostname(ancestors[i]);
          if (host !== 'linux.do' && host !== 'challenges.cloudflare.com') {
            return false;
          }
        }
        return true;
      }
    } catch {
      // 忽略读取 ancestorOrigins 失败，回退 referrer 检查
    }
    return getOriginHostname(document.referrer) === 'linux.do';
  }

  const isChallengeFrameContext = isLinuxDoChallengeFrame();
  const isLinuxDoTopContext = location.hostname === 'linux.do' && !isSubFrame;
  if (!isChallengeFrameContext && !isLinuxDoTopContext) {
    return;
  }

  const storage = isLinuxDoTopContext ? createStorage() : null;
  const state = isLinuxDoTopContext ? loadJson(KEY_STATE, createDefaultState()) : null;
  const visited = isLinuxDoTopContext ? new Set(loadJson(KEY_VISITED, [])) : null;
  const skippedTopics = isLinuxDoTopContext ? loadSkippedTopics() : null;
  const failedTopicAttempts = new Map();

  let busy = false;
  let runEpoch = 0;
  let retryTimerId = null;
  let retryDeadline = 0;
  let watchdogTimerId = null;
  let navigationInFlight = false;
  let lastObservedHref = location.href;
  let lastSpaListUrl = '';
  let standbyByLock = false;
  let checkingUpdate = false;
  let updateFeedback = null;
  let availableUpdate = null;
  let gateAutoClickTimerId = null;
  let gateAutoClickRound = 0;
  let gateAutoClickExhausted = false;
  let gateAutoClickSentLogged = false;
  let gateAutoClickNoFrameLogged = false;
  let frameStatusLogged = false;
  let frameFirstClickChecked = null;
  let frameStateReported = false;
  let frameCheckedLogged = false;
  let frameHelperStarted = false;
  let frameTrustedPatchInstalled = false;
  let frameTrustedPatchEffective = false;
  let frameShadowPatchInstalled = false;
  let frameShadowPatchEffective = false;
  let frameAuthorizedUntil = 0;
  let frameAuthorizedAt = 0;
  let frameParentOrigin = '';
  let frameSpoofTrusted = false;
  let frameNoWidgetLogged = false;
  let topMessageListenerInstalled = false;
  let challengeFrameHelloLogged = false;
  const frameShadowRoots = [];
  const frameClickRecords = new WeakMap();
  const challengeFrameSources = new Map();
  const activeWaitCancels = new Set();

  let panel;
  let toggleBtnEl;
  let statusEl;
  let logsEl;
  let totalEl;
  let visitedEl;
  let waitInputEl;
  let waitHintEl;
  let listModeEl;
  let deepReadToggleEl;
  let themeToggleEl;
  let collapseToggleEl;
  let checkUpdateBtnEl;
  let versionLabelEl;
  let updateBannerEl;
  let updateTextEl;
  let updateApplyBtnEl;
  let updateDismissBtnEl;
  let panelBodyEl;

  bootstrap();

  function createDefaultState() {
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

  function bootstrap() {
    if (isChallengeFrameContext) {
      startFrameChallengeHelper();
      return;
    }

    if (!isLinuxDoTopContext) return;

    if (!topMessageListenerInstalled) {
      topMessageListenerInstalled = true;
      pageWindow.addEventListener('message', handleChallengeFrameMessage);
    }

    // document-start 时 DOM 尚未就绪，等 DOMContentLoaded 后再建看板
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
      return;
    }

    normalizeState();
    panel = createPanel();
    if (!panel) return;
    cacheUiRefs();
    bindUiEvents();
    installRouteAndLifecycleWatchers();
    applyTheme();
    applyPanelCollapsed();
    applyPanelPosition();
    syncUi();
    window.addEventListener('resize', keepPanelInViewport);

    if (state.running) {
      if (state.cooldownUntil > Date.now()) {
        const remainMs = state.cooldownUntil - Date.now();
        const remainSec = Math.max(1, Math.round(remainMs / 1000));
        updateStatus(`${state.cooldownReason || '冷却等待中'}，剩余 ${remainSec} 秒后自动恢复`);
        scheduleResume(remainMs);
      } else {
        state.cooldownUntil = 0;
        state.cooldownReason = '';
        saveState();
        addLog('页面就绪，恢复自动浏览');
        scheduleResume(randomInt(800, 1500));
      }
    }

    scheduleAutoUpdateCheck();
  }

  function normalizeState() {
    if (typeof state.running !== 'boolean') state.running = false;
    const validModes = ['auto', ...CONFIG.listPaths];
    if (!validModes.includes(state.listMode)) state.listMode = CONFIG.defaultListMode;
    if (typeof state.deepRead !== 'boolean') state.deepRead = false;
    if (typeof state.collapsed !== 'boolean') state.collapsed = false;
    if (!['dark', 'light'].includes(state.theme)) state.theme = 'dark';

    const ensureNonNegInt = (key) => {
      const value = state[key];
      state[key] = typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
    };
    const ensureNonNegNum = (key) => {
      const value = state[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) state[key] = 0;
    };
    const ensureString = (key) => {
      if (typeof state[key] !== 'string') state[key] = '';
    };

    ensureNonNegInt('listPathIndex');
    state.listPathIndex %= CONFIG.autoListPaths.length;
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
    if (state.listUrl && !isValidListUrl(state.listUrl)) {
      state.listUrl = '';
    }

    if (typeof state.reviewWaitMs !== 'number' || Number.isNaN(state.reviewWaitMs)) {
      state.reviewWaitMs = CONFIG.defaultReviewWaitMs;
    }
    state.reviewWaitMs = clamp(state.reviewWaitMs, CONFIG.minReviewWaitMs, CONFIG.maxReviewWaitMs);

    if (!isValidPanelPosition(state.panelPosition)) {
      state.panelPosition = null;
    } else {
      state.panelPosition = {
        left: Math.round(state.panelPosition.left),
        top: Math.round(state.panelPosition.top),
      };
    }

    if (!Array.isArray(state.logs)) {
      state.logs = [];
    } else {
      state.logs = state.logs.filter((entry) => typeof entry === 'string').slice(-CONFIG.maxLogs);
    }
    saveState();
  }

  function isRunActive(epoch) {
    return state.running && epoch === runEpoch;
  }

  function bumpRunEpoch() {
    runEpoch += 1;
    clearRetryTimer();
    for (const cancel of activeWaitCancels) {
      cancel();
    }
    activeWaitCancels.clear();
  }

  function clearRetryTimer() {
    if (retryTimerId !== null) {
      clearTimeout(retryTimerId);
      retryTimerId = null;
    }
    retryDeadline = 0;
  }

  function scheduleRetry(delayMs, onFire, epoch = runEpoch) {
    clearRetryTimer();
    retryDeadline = Date.now() + delayMs;
    retryTimerId = setTimeout(() => {
      retryTimerId = null;
      retryDeadline = 0;
      if (!isRunActive(epoch) || busy || navigationInFlight) return;
      onFire();
    }, delayMs);
  }

  function scheduleResume(delayMs) {
    scheduleRetry(delayMs, () => {
      void run();
    });
  }

  function triggerHardNavigation(url) {
    releaseLockIfOwned();
    navigationInFlight = true;
    setTimeout(() => {
      navigationInFlight = false;
    }, CONFIG.pageReadyTimeoutMs);
    location.href = url;
  }

  function readTabLock() {
    const lock = loadJson(KEY_LOCK, null);
    if (!lock || typeof lock !== 'object' || typeof lock.tabId !== 'string' || typeof lock.expiresAt !== 'number') {
      return null;
    }
    return lock;
  }

  function tryAcquireLock() {
    const now = Date.now();
    const lock = readTabLock();
    if (lock && lock.tabId !== TAB_ID && lock.expiresAt > now) {
      return false;
    }
    saveJson(KEY_LOCK, { tabId: TAB_ID, expiresAt: now + CONFIG.lockTtlMs });
    const confirmed = readTabLock();
    return Boolean(confirmed && confirmed.tabId === TAB_ID);
  }

  function renewLockIfOwned() {
    const lock = readTabLock();
    if (!lock || lock.tabId === TAB_ID || lock.expiresAt <= Date.now()) {
      saveJson(KEY_LOCK, { tabId: TAB_ID, expiresAt: Date.now() + CONFIG.lockTtlMs });
    }
  }

  function releaseLockIfOwned() {
    const lock = readTabLock();
    if (lock && lock.tabId === TAB_ID) {
      storage.removeItem(KEY_LOCK);
    }
  }

  function installRouteAndLifecycleWatchers() {
    if (!pageWindow.__ldAutoReaderRouteHooked) {
      pageWindow.__ldAutoReaderRouteHooked = true;
      const wrapHistory = (methodName) => {
        const original = pageWindow.history && pageWindow.history[methodName];
        if (typeof original !== 'function') return;
        pageWindow.history[methodName] = function (...args) {
          const result = original.apply(this, args);
          document.dispatchEvent(new Event('ld-auto-reader-route'));
          return result;
        };
      };
      wrapHistory('pushState');
      wrapHistory('replaceState');
      pageWindow.addEventListener('popstate', () => {
        document.dispatchEvent(new Event('ld-auto-reader-route'));
      });
    }

    document.addEventListener('ld-auto-reader-route', handlePossibleRouteChange);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        wakeUpIfNeeded('切回前台，恢复检查');
      }
    });
    window.addEventListener('pageshow', () => {
      wakeUpIfNeeded('页面重新激活，恢复检查');
    });
    window.addEventListener('online', () => {
      wakeUpIfNeeded('网络恢复，恢复检查');
    });
    window.addEventListener('storage', (event) => {
      if (event.key === KEY_STATE) {
        const latest = loadJson(KEY_STATE, null);
        if (latest && latest.running === false && state.running) {
          bumpRunEpoch();
          releaseLockIfOwned();
          standbyByLock = false;
          navigationInFlight = false;
          state.running = false;
          state.pendingTopicId = '';
          state.cooldownUntil = 0;
          state.cooldownReason = '';
          state.waitingGateReason = '';
          state.statusText = latest.statusText || '';
          state.lastStopReason = latest.lastStopReason || '';
          syncUi();
          return;
        }
        if (latest && latest.running === true && !state.running) {
          state.running = true;
          state.listMode = latest.listMode || state.listMode;
          state.reviewWaitMs = latest.reviewWaitMs || state.reviewWaitMs;
          if (typeof latest.deepRead === 'boolean') state.deepRead = latest.deepRead;
          scheduleResume(500);
          return;
        }
      }
      if (event.key === KEY_LOCK && state.running && standbyByLock && !busy) {
        if (tryAcquireLock()) {
          standbyByLock = false;
          addLog('主控标签页已释放，接管自动浏览');
          scheduleResume(400);
        }
      }
    });
    const onUnload = () => {
      navigationInFlight = true;
      releaseLockIfOwned();
    };
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pagehide', onUnload);
    if (pageWindow && pageWindow !== window && typeof pageWindow.addEventListener === 'function') {
      pageWindow.addEventListener('beforeunload', onUnload);
      pageWindow.addEventListener('pagehide', onUnload);
    }

    if (watchdogTimerId === null) {
      watchdogTimerId = setInterval(() => {
        handlePossibleRouteChange();
        if (!state.running) return;

        if (state.waitingGateReason) {
          const gate = detectGateState();
          if (!gate && hasMainOutletContent()) {
            state.waitingGateReason = '';
            saveState();
            stopGateAutoClick();
            addLog('人机验证已通过，自动恢复浏览');
            scheduleResume(500);
          }
          return;
        }

        if (standbyByLock) {
          if (tryAcquireLock()) {
            standbyByLock = false;
            addLog('接管自动化主控权，继续浏览');
            scheduleResume(400);
          }
          return;
        }

        if (busy) {
          if (!navigationInFlight) {
            renewLockIfOwned();
          }
        } else if (!navigationInFlight && retryTimerId === null) {
          if (state.cooldownUntil > Date.now()) {
            scheduleResume(state.cooldownUntil - Date.now());
            return;
          }
          addLog('看门狗唤醒任务');
          void run();
        }
      }, CONFIG.watchdogIntervalMs);
    }
  }

  function handlePossibleRouteChange() {
    if (location.href === lastObservedHref) return;
    const prevTopicId = getTopicId(lastObservedHref);
    const nextTopicId = getTopicId(location.href);
    lastObservedHref = location.href;

    // 同一帖子内因滚动更新楼层号（如 /t/topic/123 -> /t/topic/123/5）不应打断正在进行的硬跳转
    if (navigationInFlight && prevTopicId && prevTopicId === nextTopicId) {
      return;
    }

    navigationInFlight = false;
    if (state.running && state.waitingGateReason && !detectGateState() && hasMainOutletContent()) {
      state.waitingGateReason = '';
      saveState();
      stopGateAutoClick();
      addLog('页面已恢复正常，自动继续浏览');
      scheduleResume(400);
      return;
    }
    if (state.running && !busy && retryTimerId === null && !state.waitingGateReason) {
      scheduleResume(350);
    }
  }

  function wakeUpIfNeeded(reason) {
    if (!state.running || busy || navigationInFlight) return;
    if (state.waitingGateReason) {
      if (!detectGateState() && hasMainOutletContent()) {
        state.waitingGateReason = '';
        saveState();
        stopGateAutoClick();
        addLog('验证已完成，自动恢复浏览');
        scheduleResume(300);
      }
      return;
    }
    if (retryTimerId !== null && Date.now() < retryDeadline) return;
    addLog(reason);
    scheduleResume(250);
  }

  function hasMainOutletContent() {
    return Boolean(document.querySelector('#main-outlet, .topic-list, .topic-post, #post_1'));
  }

  function detectGateState() {
    const hasMainContent = hasMainOutletContent();

    if (!hasMainContent) {
      if (CHALLENGE_TITLE_RE.test(document.title || '')) {
        return { type: 'challenge', reason: '检测到 Cloudflare 人机验证，通过后将自动继续' };
      }
      for (const selector of CHALLENGE_SELECTORS) {
        if (document.querySelector(selector)) {
          return { type: 'challenge', reason: '检测到 Cloudflare 人机验证，通过后将自动继续' };
        }
      }
      for (const frame of document.querySelectorAll('iframe[src*="challenges.cloudflare.com"]')) {
        const rect = frame.getBoundingClientRect();
        if (rect.width > 50 && rect.height > 30) {
          return { type: 'challenge', reason: '检测到可见的人机验证框，通过后将自动继续' };
        }
      }
    }

    if (location.pathname === '/login') {
      return { type: 'hard', reason: '检测到跳转至登录页，请重新登录后再点击开始' };
    }

    const body = document.body;
    if (
      body
      && body.classList
      && body.classList.contains('anon')
      && !document.querySelector('.current-user')
      && hasMainContent
    ) {
      return { type: 'hard', reason: '检测到当前未登录 Linux.do，请先登录后再点击开始' };
    }

    if (!hasMainContent && body && /too many requests|rate limit|error 429/i.test(body.textContent || '')) {
      return { type: 'ratelimit', reason: '检测到请求频率受限（429）' };
    }

    return null;
  }

  function findTopicRetryButton() {
    const scoped = document.querySelector(
      '.topic-error button, .topic-error .btn-primary, #main-outlet .topic-error .btn',
    );
    if (scoped && isVisible(scoped)) return scoped;
    for (const btn of document.querySelectorAll('#main-outlet button, #main-outlet .btn')) {
      if (isVisible(btn) && /^(重试|retry)$/i.test((btn.textContent || '').trim())) {
        return btn;
      }
    }
    return null;
  }

  function detectTopicError() {
    if (document.querySelector(TOPIC_POST_SELECTOR)) return false;
    if (document.querySelector(TOPIC_ERROR_SELECTOR)) return true;
    const outlet = document.querySelector('#main-outlet');
    if (outlet && TOPIC_ERROR_TEXT_RE.test(outlet.textContent || '')) return true;
    return false;
  }

  function enterAutoCooldown(reason, delayMs, shouldReloadOnResume = false) {
    if (!state.running) return;
    bumpRunEpoch();
    const epoch = runEpoch;
    const safeDelayMs = Math.max(5000, delayMs);
    const waitSec = Math.round(safeDelayMs / 1000);
    state.cooldownUntil = Date.now() + safeDelayMs;
    state.cooldownReason = reason;
    state.waitingGateReason = '';
    stopGateAutoClick();
    const msg = `${reason}，${waitSec} 秒后自动恢复`;
    updateStatus(msg);
    addLog(msg);
    saveState();
    syncUi();

    scheduleRetry(safeDelayMs, () => {
      state.cooldownUntil = 0;
      state.cooldownReason = '';
      saveState();
      if (shouldReloadOnResume) {
        const target = state.listUrl || pickListUrl();
        if (target) {
          triggerHardNavigation(target);
          return;
        }
      }
      void run();
    }, epoch);
  }

  function enterGateWait(reason, epoch) {
    if (!isRunActive(epoch)) return;
    bumpRunEpoch();
    const nextEpoch = runEpoch;
    state.waitingGateReason = reason;
    state.cooldownUntil = 0;
    state.cooldownReason = '';
    updateStatus(`暂停等待：${reason}`);
    addLog(`等待验证：${reason}`);
    saveState();
    syncUi();
    startGateAutoClick();

    scheduleRetry(CONFIG.gatePollIntervalMs, () => {
      const gate = detectGateState();
      if (!gate && hasMainOutletContent()) {
        state.waitingGateReason = '';
        saveState();
        stopGateAutoClick();
        addLog('人机验证已通过，自动恢复浏览');
        void run();
      } else {
        enterGateWait((gate && gate.reason) || reason, nextEpoch);
      }
    }, nextEpoch);
  }

  async function abortIfGateDetected(epoch = runEpoch) {
    let gate = detectGateState();
    if (!gate) return false;

    // 防止页面刚跳转或首屏挂载瞬间，因隐藏 Turnstile iframe 尚未切换而误判
    if (gate.type !== 'hard' && !hasMainOutletContent()) {
      await waitFor(() => hasMainOutletContent() || !detectGateState(), CONFIG.gateConfirmMs, epoch);
      if (!isRunActive(epoch)) return true;
      gate = detectGateState();
      if (!gate) return false;
    }

    if (gate.type === 'hard') {
      stop(gate.reason);
      return true;
    }
    if (gate.type === 'ratelimit') {
      const delayMs = randomInt(CONFIG.rateLimitCooldownMinMs, CONFIG.rateLimitCooldownMaxMs);
      enterAutoCooldown(gate.reason, delayMs, true);
      return true;
    }

    enterGateWait(gate.reason, epoch);
    return true;
  }

  function pruneChallengeFrameSources() {
    const now = Date.now();
    for (const [source, meta] of challengeFrameSources) {
      if (now - meta.lastSeen > 30000) {
        challengeFrameSources.delete(source);
      }
    }
  }

  function postChallengeClickAuth(source, origin) {
    try {
      source.postMessage(
        { __ldAutoReader: 'click-challenge', version: CONFIG.version },
        origin || '*',
      );
    } catch {
      // 框架可能已卸载
    }
  }

  function requestChallengeFrameClick() {
    pruneChallengeFrameSources();
    let sent = 0;
    for (const [source, meta] of challengeFrameSources) {
      postChallengeClickAuth(source, meta.origin);
      sent += 1;
    }
    return sent;
  }

  function handleChallengeFrameMessage(event) {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (getOriginHostname(event.origin) !== 'challenges.cloudflare.com') return;

    if (data.__ldAutoReader === 'challenge-frame-hello') {
      const source = event.source;
      if (!source) return;
      challengeFrameSources.set(source, { origin: event.origin, lastSeen: Date.now() });
      if (!challengeFrameHelloLogged) {
        challengeFrameHelloLogged = true;
        const sandbox = data.sandbox ? `，沙箱：${data.sandbox}` : '';
        const patch = data.patched === false ? '，事件钩子未生效（可能被脚本管理器沙箱隔离）' : '';
        addLog(`已连接 Cloudflare 验证框架${sandbox}${patch}`);
      }
      if (state.waitingGateReason) {
        if (gateAutoClickTimerId === null && !gateAutoClickExhausted) {
          startGateAutoClick();
        }
        postChallengeClickAuth(source, event.origin);
      }
      return;
    }

    if (data.__ldAutoReader !== 'challenge-frame-status') return;

    const status = String(data.status || '');
    if (status === 'clicked') {
      const detail = data.detail && typeof data.detail === 'object' ? data.detail : null;
      const parts = [];
      if (detail && detail.target) parts.push(detail.target);
      if (detail && typeof detail.checked === 'boolean') parts.push(`checked=${detail.checked}`);
      if (detail && detail.aria) parts.push(`aria=${String(detail.aria).slice(0, 40)}`);
      const suffix = parts.length > 0 ? `（${parts.join('，')}）` : '';

      if (!frameStatusLogged) {
        frameStatusLogged = true;
        frameFirstClickChecked = Boolean(detail && detail.checked === true);
        addLog(`已在 Cloudflare 验证框架内自动点击人机验证${suffix}`);
      } else if (detail && detail.checked === true && frameFirstClickChecked === false) {
        frameFirstClickChecked = true;
        addLog('再次点击后复选框已勾选');
      }
      return;
    }
    if (status === 'clicked-state') {
      const detail = data.detail && typeof data.detail === 'object' ? data.detail : {};
      if (!frameStateReported) {
        frameStateReported = true;
        addLog(`点击后 2.5 秒复选框 checked=${detail.checked === true}`);
      }
      return;
    }
    if (status === 'checked') {
      if (!frameCheckedLogged) {
        frameCheckedLogged = true;
        addLog('验证框架报告已通过验证，等待页面自动恢复');
      }
      return;
    }
    if (status === 'no-widget' && !gateAutoClickNoFrameLogged) {
      gateAutoClickNoFrameLogged = true;
      addLog('验证框架内未找到复选框，请手动完成验证');
    }
  }

  function startGateAutoClick() {
    if (gateAutoClickExhausted || gateAutoClickTimerId !== null) return;
    gateAutoClickRound = 0;
    gateAutoClickSentLogged = false;
    gateAutoClickNoFrameLogged = false;
    frameStatusLogged = false;
    frameFirstClickChecked = null;
    frameStateReported = false;
    frameCheckedLogged = false;
    gateAutoClickTimerId = setInterval(tickGateAutoClick, CONFIG.gateAutoClickRoundIntervalMs);
    tickGateAutoClick();
  }

  function tickGateAutoClick() {
    if (!state.running || !state.waitingGateReason) {
      stopGateAutoClick();
      return;
    }
    if (gateAutoClickRound >= CONFIG.gateAutoClickMaxRounds) {
      gateAutoClickExhausted = true;
      stopGateAutoClick(false);
      addLog('自动点击验证已尝试多轮，如仍显示验证请手动点击一次');
      return;
    }

    gateAutoClickRound += 1;
    const sent = requestChallengeFrameClick();
    if (sent > 0) {
      if (!gateAutoClickSentLogged) {
        gateAutoClickSentLogged = true;
        addLog(`已向 ${sent} 个 Cloudflare 验证框架发送自动点击请求`);
      }
    } else if (!gateAutoClickNoFrameLogged) {
      gateAutoClickNoFrameLogged = true;
      addLog('等待 Cloudflare 验证框架上报，暂未收到可授权框架');
    }
  }

  function stopGateAutoClick(resetExhausted = true) {
    if (gateAutoClickTimerId !== null) {
      clearInterval(gateAutoClickTimerId);
      gateAutoClickTimerId = null;
    }
    gateAutoClickRound = 0;
    gateAutoClickSentLogged = false;
    gateAutoClickNoFrameLogged = false;
    if (resetExhausted) {
      gateAutoClickExhausted = false;
    }
  }

  function startFrameChallengeHelper() {
    if (frameHelperStarted) return;
    frameHelperStarted = true;
    try {
      installTrustedEventPatch();
    } catch {
      // 补丁失败时仍保持框架上报，便于看板诊断
    }
    try {
      installAttachShadowPatch();
    } catch {
      // 补丁失败时仍保持框架上报，便于看板诊断
    }
    pageWindow.addEventListener('message', handleChallengeFrameAuthMessage);
    sendChallengeFrameHello();
    setInterval(sendChallengeFrameHello, CONFIG.frameHelloIntervalMs);
    try {
      const observer = new pageWindow.MutationObserver(() => {
        tryClickChallengeCheckbox();
      });
      observer.observe(pageWindow.document, { childList: true, subtree: true });
    } catch {
      // 忽略观察失败
    }
  }

  function sendChallengeFrameHello() {
    try {
      // 使用 * 是因为顶层页面可能带端口；消息不含敏感信息，授权仍校验来源
      pageWindow.parent.postMessage(
        {
          __ldAutoReader: 'challenge-frame-hello',
          version: CONFIG.version,
          sandbox: getFrameSandboxMode(),
          patched: frameTrustedPatchEffective && frameShadowPatchEffective,
        },
        '*',
      );
    } catch {
      // 父页面不存在
    }
  }

  function getFrameSandboxMode() {
    try {
      if (typeof GM_info !== 'undefined' && GM_info.sandboxMode) {
        return String(GM_info.sandboxMode);
      }
    } catch {
      // 忽略
    }
    return '';
  }

  function installTrustedEventPatch() {
    if (frameTrustedPatchInstalled) return;
    if (!pageWindow.EventTarget || !pageWindow.EventTarget.prototype) return;
    const ProxyCtor = pageWindow.Proxy || Proxy;
    if (typeof ProxyCtor !== 'function') return;
    const proto = pageWindow.EventTarget.prototype;
    const originalAdd = proto.addEventListener;
    if (typeof originalAdd !== 'function') return;

    proto.addEventListener = new ProxyCtor(originalAdd, {
      apply(target, thisArg, args) {
        const listener = args[1];
        if (typeof listener === 'function') {
          args[1] = new ProxyCtor(listener, {
            apply(fn, that, handlerArgs) {
              if (frameSpoofTrusted && handlerArgs.length > 0 && handlerArgs[0]) {
                handlerArgs[0] = wrapTrustedEvent(handlerArgs[0]);
              }
              return Reflect.apply(fn, that, handlerArgs);
            },
          });
        }
        return Reflect.apply(target, thisArg, args);
      },
    });
    frameTrustedPatchInstalled = true;

    // 探测监听器补丁是否真正作用于页面 realm
    try {
      let probeTrusted = false;
      const probe = pageWindow.document.createElement('div');
      probe.addEventListener('ld-auto-reader-probe', (event) => {
        probeTrusted = event.isTrusted === true;
      });
      frameSpoofTrusted = true;
      try {
        probe.dispatchEvent(new pageWindow.Event('ld-auto-reader-probe'));
      } finally {
        frameSpoofTrusted = false;
      }
      frameTrustedPatchEffective = probeTrusted;
    } catch {
      frameTrustedPatchEffective = false;
    }
  }

  function wrapTrustedEvent(event) {
    const ProxyCtor = pageWindow.Proxy || Proxy;
    if (typeof ProxyCtor !== 'function') return event;
    try {
      return new ProxyCtor(event, {
        get(target, prop) {
          if (prop === 'isTrusted') return true;
          const value = Reflect.get(target, prop, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
        set(target, prop, value) {
          return Reflect.set(target, prop, value, target);
        },
        getPrototypeOf(target) {
          return Reflect.getPrototypeOf(target);
        },
      });
    } catch {
      return event;
    }
  }

  function installAttachShadowPatch() {
    if (frameShadowPatchInstalled) return;
    if (!pageWindow.Element || !pageWindow.Element.prototype) return;
    const ProxyCtor = pageWindow.Proxy || Proxy;
    if (typeof ProxyCtor !== 'function') return;
    const proto = pageWindow.Element.prototype;
    const originalAttach = proto.attachShadow;
    if (typeof originalAttach !== 'function') return;

    proto.attachShadow = new ProxyCtor(originalAttach, {
      apply(target, thisArg, args) {
        const shadow = Reflect.apply(target, thisArg, args);
        watchFrameShadowRoot(shadow);
        return shadow;
      },
    });
    frameShadowPatchInstalled = true;

    // 探测补丁是否真正作用于页面 realm；脚本管理器沙箱隔离时会为 false
    try {
      const probe = pageWindow.document.createElement('div');
      const probeShadow = probe.attachShadow({ mode: 'closed' });
      frameShadowPatchEffective = frameShadowRoots.includes(probeShadow);
      const index = frameShadowRoots.indexOf(probeShadow);
      if (index >= 0) {
        frameShadowRoots.splice(index, 1);
      }
    } catch {
      frameShadowPatchEffective = false;
    }
  }

  function watchFrameShadowRoot(shadow) {
    if (!shadow || frameShadowRoots.includes(shadow)) return;
    frameShadowRoots.push(shadow);
    tryClickChallengeCheckbox();
    try {
      const observer = new pageWindow.MutationObserver(() => {
        tryClickChallengeCheckbox();
      });
      observer.observe(shadow, { childList: true, subtree: true });
    } catch {
      // 忽略不可观察的阴影根
    }
  }

  function collectFrameCheckboxInputs() {
    const shadowInputs = [];
    for (const root of frameShadowRoots) {
      try {
        for (const input of root.querySelectorAll('input[type="checkbox"]')) {
          if (!shadowInputs.includes(input)) shadowInputs.push(input);
        }
      } catch {
        // 忽略不可查询的根
      }
    }
    if (shadowInputs.length > 0) return shadowInputs;

    const lightInputs = [];
    try {
      for (const input of pageWindow.document.querySelectorAll('input[type="checkbox"]')) {
        lightInputs.push(input);
      }
    } catch {
      // 忽略
    }
    return lightInputs;
  }

  function tryClickChallengeCheckbox() {
    if (!frameAuthorizedUntil || Date.now() > frameAuthorizedUntil) return;

    const inputs = collectFrameCheckboxInputs();
    if (inputs.length === 0) {
      if (!frameNoWidgetLogged && frameAuthorizedAt && Date.now() - frameAuthorizedAt > 3000) {
        frameNoWidgetLogged = true;
        postChallengeFrameStatus('no-widget');
      }
      return;
    }

    const visibleInputs = inputs.filter((input) => isVisible(input));
    const input = visibleInputs[0] || inputs[0];
    if (!input || input.disabled) return;

    const record = frameClickRecords.get(input) || { count: 0, lastAt: 0 };
    if (record.count >= CONFIG.frameClickMaxPerInput) return;
    if (Date.now() - record.lastAt < CONFIG.frameClickRetryMs) return;
    record.count += 1;
    record.lastAt = Date.now();
    frameClickRecords.set(input, record);

    // Turnstile 的 checked 只表示复选框被勾选，不等于验证已通过。
    // 第一次点击可能发生在验证处理器就绪前，因此重试前先复位，确保每次都有一次真实点击。
    if (input.checked) {
      try {
        input.checked = false;
      } catch {
        // 忽略只读 check 状态
      }
    }

    const result = clickChallengeControl(input);
    postChallengeFrameStatus('clicked', {
      target: result.target,
      checked: Boolean(input.checked),
      aria: input.getAttribute ? String(input.getAttribute('aria-label') || '') : '',
      inputVisible: isVisible(input),
      attempt: record.count,
    });
    scheduleFrameClickStateReport(input);
  }

  function findChallengeLabel(input) {
    try {
      if (input.closest) {
        const wrapped = input.closest('label');
        if (wrapped) return wrapped;
      }
      if (input.id) {
        for (const label of pageWindow.document.querySelectorAll('label')) {
          if (label.htmlFor === input.id) return label;
        }
      }
    } catch {
      // 忽略
    }
    return null;
  }

  function clickChallengeControl(input) {
    let target = 'input';
    dispatchTrustedClick(input);
    if (!input.checked) {
      const label = findChallengeLabel(input);
      if (label) {
        target = 'label';
        dispatchTrustedClick(label);
      }
    }
    return { target, checked: Boolean(input.checked) };
  }

  function scheduleFrameClickStateReport(input) {
    try {
      setTimeout(() => {
        try {
          postChallengeFrameStatus('clicked-state', {
            checked: Boolean(input.checked),
            connected: Boolean(input.isConnected),
          });
        } catch {
          // 忽略
        }
      }, 2500);
    } catch {
      // 忽略
    }
  }

  function dispatchTrustedClick(element) {
    frameSpoofTrusted = true;
    try {
      const rect = element.getBoundingClientRect();
      const clientX = Math.round(rect.left + Math.min(rect.width || 0, 300) / 2);
      const clientY = Math.round(rect.top + (rect.height || 0) / 2);
      const screenX = Math.round((Number(pageWindow.screenX) || 0) + clientX);
      const screenY = Math.round((Number(pageWindow.screenY) || 0) + clientY);

      const base = {
        bubbles: true,
        cancelable: true,
        composed: true,
        view: pageWindow,
        clientX,
        clientY,
        screenX,
        screenY,
        button: 0,
        buttons: 0,
        detail: 1,
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      };

      const PointerCtor = pageWindow.PointerEvent;
      const MouseCtor = pageWindow.MouseEvent;
      const fire = (type, Ctor, overrides = {}) => {
        if (typeof Ctor !== 'function') return false;
        try {
          element.dispatchEvent(new Ctor(type, { ...base, ...overrides }));
          return true;
        } catch {
          return false;
        }
      };

      if (PointerCtor) {
        fire('pointerover', PointerCtor);
        fire('pointerenter', PointerCtor, { bubbles: false });
        fire('pointermove', PointerCtor);
        fire('pointerdown', PointerCtor, { buttons: 1 });
      }
      fire('mousedown', MouseCtor || PointerCtor, { buttons: 1 });
      if (PointerCtor) {
        fire('pointerup', PointerCtor);
      }
      fire('mouseup', MouseCtor || PointerCtor);
      return fire('click', PointerCtor || MouseCtor);
    } catch {
      return false;
    } finally {
      frameSpoofTrusted = false;
    }
  }

  function handleChallengeFrameAuthMessage(event) {
    if (getOriginHostname(event.origin) !== 'linux.do') return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.__ldAutoReader !== 'click-challenge') return;

    frameParentOrigin = event.origin;
    frameAuthorizedUntil = Date.now() + CONFIG.frameAuthTtlMs;
    frameAuthorizedAt = Date.now();
    tryClickChallengeCheckbox();
  }

  function postChallengeFrameStatus(status, detail) {
    try {
      pageWindow.parent.postMessage(
        {
          __ldAutoReader: 'challenge-frame-status',
          status,
          detail: detail || null,
          version: CONFIG.version,
        },
        frameParentOrigin || '*',
      );
    } catch {
      // 父页面可能已关闭
    }
  }

  async function run() {
    if (busy || !state.running) return;
    if (state.cooldownUntil > 0) {
      const remainMs = state.cooldownUntil - Date.now();
      if (remainMs > 0) {
        scheduleResume(remainMs + 50);
        return;
      }
      state.cooldownUntil = 0;
      state.cooldownReason = '';
      saveState();
    }
    if (!tryAcquireLock()) {
      standbyByLock = true;
      updateStatus('待命中：其他标签页正在执行自动浏览');
      syncUi();
      return;
    }
    standbyByLock = false;
    clearRetryTimer();
    busy = true;
    const epoch = runEpoch;

    try {
      while (isRunActive(epoch)) {
        renewLockIfOwned();
        if (await abortIfGateDetected(epoch)) return;

        if (isTopicPage()) {
          const completed = await inspectCurrentTopic(epoch);
          if (!completed || !isRunActive(epoch)) return;

          if (state.topicsSinceRest >= CONFIG.restEveryTopics) {
            const restMs = randomInt(CONFIG.restMinMs, CONFIG.restMaxMs);
            state.topicsSinceRest = 0;
            saveState();
            const restSec = Math.round(restMs / 1000);
            updateStatus(`连续浏览 ${CONFIG.restEveryTopics} 篇，防风控休息 ${restSec} 秒`);
            addLog(`防风控间歇休息 ${restSec} 秒`);
            if (!(await wait(restMs, epoch))) return;
          }

          const returnedInSpa = await goToList(epoch);
          if (!returnedInSpa || !isRunActive(epoch)) return;
          continue;
        }

        if (!isListPage()) {
          updateStatus('当前不在列表页，准备跳转');
          const movedInSpa = await goToList(epoch);
          if (!movedInSpa || !isRunActive(epoch)) return;
          continue;
        }

        const navigatedInSpa = await openNextTopic(epoch);
        if (!navigatedInSpa || !isRunActive(epoch)) return;
      }
    } catch (error) {
      const message = error && error.message ? error.message : String(error);
      handleRecoverableFailure(`运行异常：${message}`, epoch);
    } finally {
      busy = false;
      syncUi();
    }
  }

  async function openNextTopic(epoch) {
    updateStatus(`等待列表 (${getActiveListPath()}) 加载...`);
    const ready = await waitFor(
      () => queryTopicLinks().length > 0 || Boolean(detectGateState()),
      CONFIG.pageReadyTimeoutMs,
      epoch,
    );
    if (!isRunActive(epoch)) return false;
    if (await abortIfGateDetected(epoch)) return false;

    if (!ready) {
      handleRecoverableFailure('等待帖子列表超时', epoch, true);
      return false;
    }

    let links = collectTopicLinks();
    if (links.length === 0) {
      links = await tryLoadMoreTopics(epoch);
      if (!isRunActive(epoch)) return false;
      if (await abortIfGateDetected(epoch)) return false;
      if (!isListPage() || isTopicPage()) return false;
    }

    if (links.length === 0) {
      const switched = await tryRotateNextList(epoch);
      if (switched) return true;
      if (!isRunActive(epoch)) return false;
      scheduleListRefreshWait(epoch);
      return false;
    }

    state.listSweepTriedCount = 0;
    const nextLink = links[0];
    const topicId = getTopicId(nextLink.href);
    if (!topicId) {
      handleRecoverableFailure('帖子链接无效', epoch, false);
      return false;
    }

    const thinkDelayMs = randomInt(CONFIG.preClickMinMs, CONFIG.preClickMaxMs);
    updateStatus(`准备打开帖子 ${topicId}`);
    if (!(await wait(thinkDelayMs, epoch))) return false;
    if (await abortIfGateDetected(epoch)) return false;

    if (!isListPage() || isTopicPage()) {
      return false;
    }

    state.pendingTopicId = topicId;
    state.listUrl = isValidListUrl(location.href) ? location.href : pickListUrl();
    lastSpaListUrl = state.listUrl;
    saveState();
    syncUi();

    const switchedInSpa = await navigateToTopic(nextLink, topicId, epoch);
    if (!isRunActive(epoch)) return false;

    if (switchedInSpa) {
      return true;
    }

    if (getTopicId(location.href) !== topicId) {
      addLog(`帖子 ${topicId} 回退整页跳转`);
      triggerHardNavigation(nextLink.href);
    }
    return false;
  }

  async function tryRotateNextList(epoch) {
    if (state.listMode !== 'auto') return false;
    const paths = CONFIG.autoListPaths;
    if (paths.length <= 1) return false;

    state.listSweepTriedCount += 1;
    if (state.listSweepTriedCount >= paths.length) {
      state.listSweepTriedCount = 0;
      state.listPathIndex = 0;
      state.listUrl = pickListUrl();
      saveState();
      return false;
    }

    state.listPathIndex = (state.listPathIndex + 1) % paths.length;
    const nextPath = getActiveListPath();
    const nextUrl = new URL(nextPath, location.origin).href;
    state.listUrl = nextUrl;
    saveState();
    addLog(`当前列表暂无新帖，切换至 ${nextPath}`);
    updateStatus(`切换列表 ${nextPath}`);

    const switchedInSpa = await navigateToListInSpa(nextUrl, epoch);
    if (!isRunActive(epoch)) return false;
    if (switchedInSpa) return true;

    triggerHardNavigation(nextUrl);
    return false;
  }

  function isSafeShowMoreControl(el) {
    if (!el || !isVisible(el)) return false;
    if (el.closest && el.closest(NON_LIST_CONTAINER_SELECTOR)) return false;
    if (el.tagName === 'A') {
      const rawHref = (el.getAttribute('href') || '').trim();
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) {
        return true;
      }
      try {
        const parsed = new URL(rawHref, location.origin);
        return parsed.origin === location.origin && isValidListUrl(parsed.href) && !getTopicId(parsed.href);
      } catch {
        return false;
      }
    }
    return true;
  }

  function findShowMoreControl() {
    for (const selector of SHOW_MORE_SELECTORS) {
      for (const el of document.querySelectorAll(selector)) {
        if (isSafeShowMoreControl(el)) return el;
      }
    }
    return null;
  }

  async function tryLoadMoreTopics(epoch) {
    if (!isListPage() || isTopicPage()) return [];

    const showMoreBtn = findShowMoreControl();
    if (showMoreBtn) {
      addLog('尝试加载顶部新话题提示');
      showMoreBtn.click();
      await waitFor(() => collectTopicLinks().length > 0 || !isListPage() || isTopicPage(), 5000, epoch);
      if (!isRunActive(epoch) || !isListPage() || isTopicPage()) return [];
      const afterBanner = collectTopicLinks();
      if (afterBanner.length > 0) return afterBanner;
    }

    if (!isListPage() || isTopicPage()) return [];
    const beforeCount = queryTopicLinks().length;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    addLog('列表底部滚动加载更多');
    await waitFor(
      () => collectTopicLinks().length > 0 || queryTopicLinks().length > beforeCount || !isListPage() || isTopicPage(),
      6000,
      epoch,
    );
    if (!isRunActive(epoch) || !isListPage() || isTopicPage()) return [];
    return collectTopicLinks();
  }

  function scheduleListRefreshWait(epoch) {
    if (!isRunActive(epoch)) return;
    const delayMs = randomInt(CONFIG.emptyListRetryMinMs, CONFIG.emptyListRetryMaxMs);
    const waitSec = Math.round(delayMs / 1000);
    const msg = `所有列表暂无未读新帖，${waitSec} 秒后刷新重扫`;
    updateStatus(msg);
    addLog(msg);
    scheduleRetry(delayMs, () => {
      state.listPathIndex = 0;
      const target = pickListUrl();
      state.listUrl = target;
      saveState();
      if (target) {
        triggerHardNavigation(target);
      } else {
        void run();
      }
    }, epoch);
  }

  async function navigateToTopic(linkEl, topicId, epoch) {
    if (linkEl.target && linkEl.target !== '_self') {
      return false;
    }
    const previousHref = location.href;
    try {
      linkEl.click();
    } catch {
      return false;
    }

    return waitFor(
      () => getTopicId(location.href) === topicId || (location.href !== previousHref && isTopicPage()),
      getEffectiveSpaTimeoutMs(),
      epoch,
    );
  }

  async function inspectCurrentTopic(epoch) {
    const topicId = getTopicId(location.href);
    if (!topicId) return false;

    if (state.pendingTopicId && state.pendingTopicId !== topicId) {
      rememberVisited(state.pendingTopicId);
      addLog(`帖子变更：预期 ${state.pendingTopicId}，实际 ${topicId}`);
    }

    if (state.lastCountedTopicId === topicId) {
      state.sameTopicRepeatCount += 1;
      if (state.sameTopicRepeatCount >= 2) {
        rememberVisited(topicId);
        rememberSkipped(topicId);
        state.sameTopicRepeatCount = 0;
        state.pendingTopicId = '';
        saveState();
        addLog(`检测到停留在同一帖子 ${topicId}，已强制跳过并返回列表`);
        const target = isValidListUrl(state.listUrl) ? state.listUrl : pickListUrl();
        triggerHardNavigation(target);
        return false;
      }
      saveState();
    } else if (state.sameTopicRepeatCount !== 0) {
      state.sameTopicRepeatCount = 0;
      saveState();
    }

    updateStatus(`等待帖子 ${topicId} 正文加载`);
    let postReady = await waitFor(
      () => Boolean(document.querySelector(TOPIC_POST_SELECTOR)) || detectTopicError() || Boolean(detectGateState()),
      CONFIG.topicReadyTimeoutMs,
      epoch,
    );
    if (!isRunActive(epoch)) return false;
    if (await abortIfGateDetected(epoch)) return false;

    if (detectTopicError() || !postReady) {
      const retryBtn = findTopicRetryButton();
      if (retryBtn) {
        const cooldownMs = randomInt(6000, 10000);
        const cooldownSec = Math.round(cooldownMs / 1000);
        updateStatus(`帖子 ${topicId} 加载异常，${cooldownSec} 秒后点击页面重试`);
        addLog(`帖子 ${topicId} 加载异常，${cooldownSec} 秒后页内重试`);
        if (!(await wait(cooldownMs, epoch))) return false;
        if (await abortIfGateDetected(epoch)) return false;

        try {
          retryBtn.click();
        } catch {
          // 点击失败则直接走后续回退跳过逻辑
        }

        if (!(await wait(800, epoch))) return false;
        postReady = await waitFor(
          () => Boolean(document.querySelector(TOPIC_POST_SELECTOR)) || detectTopicError() || Boolean(detectGateState()),
          15000,
          epoch,
        );
        if (!isRunActive(epoch)) return false;
        if (await abortIfGateDetected(epoch)) return false;
      }
    }

    if (!postReady || detectTopicError() || !document.querySelector(TOPIC_POST_SELECTOR)) {
      rememberSkipped(topicId);
      addLog(`帖子 ${topicId} 重试后仍无法加载，已跳过并准备返回列表`);
      handleRecoverableFailure(`帖子 ${topicId} 无法加载`, epoch, true, topicId);
      return false;
    }

    const isHidden = document.visibilityState === 'hidden';
    const scrollableHeight = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    if (isHidden) {
      // 后台标签页受 Chrome 定时器节流影响，减少串行 wait 次数避免单篇耗时被成倍放大
      window.scrollTo({ top: Math.round(scrollableHeight * 0.55), behavior: 'auto' });
      const actualWaitMs = computeJitteredWaitMs(state.reviewWaitMs);
      updateStatus(`后台浏览帖子 ${topicId}，停留 ${formatWaitMs(actualWaitMs)}`);
      if (!(await wait(actualWaitMs, epoch))) return false;
      window.scrollTo({ top: scrollableHeight, behavior: 'auto' });
    } else if (state.deepRead) {
      const deepReadOk = await deepReadTopic(topicId, epoch);
      if (!deepReadOk || !isRunActive(epoch)) return false;
      const settleMs = Math.min(computeJitteredWaitMs(state.reviewWaitMs), 2500);
      updateStatus(`深读完成 ${topicId}，准备返回列表`);
      if (!(await wait(settleMs, epoch))) return false;
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (!(await wait(randomInt(250, 500), epoch))) return false;

      const currentScrollable = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      if (currentScrollable > 180) {
        const estimatedPasses = Math.ceil(currentScrollable / Math.max(480, window.innerHeight * 0.78));
        const passes = clamp(estimatedPasses, CONFIG.scrollPassesMin, CONFIG.scrollPassesMax);
        for (let i = 1; i <= passes; i += 1) {
          if (!isRunActive(epoch)) return false;
          const ratio = i === passes ? 1 : clamp((i / passes) * (0.9 + Math.random() * 0.15), 0.1, 1);
          const nextTop = Math.round(currentScrollable * ratio);
          window.scrollTo({ top: nextTop, behavior: 'auto' });
          const scrollPause = randomInt(CONFIG.scrollIntervalMinMs, CONFIG.scrollIntervalMaxMs);
          if (!(await wait(scrollPause, epoch))) return false;
        }
      }

      const actualWaitMs = computeJitteredWaitMs(state.reviewWaitMs);
      updateStatus(`帖子 ${topicId} 停留 ${formatWaitMs(actualWaitMs)}`);
      if (!(await wait(actualWaitMs, epoch))) return false;
    }
    if (await abortIfGateDetected(epoch)) return false;

    rememberVisited(topicId);
    failedTopicAttempts.delete(topicId);
    state.consecutiveFailures = 0;
    state.lastStopReason = '';

    if (state.lastCountedTopicId !== topicId) {
      state.totalViewed += 1;
      state.lastCountedTopicId = topicId;
    }
    state.spaCycles += 1;
    state.topicsSinceRest += 1;
    saveState();
    syncUi();
    return true;
  }

  async function deepReadTopic(topicId, epoch) {
    const startedAt = Date.now();
    let stagnantCount = 0;
    let pass = 0;

    window.scrollTo({ top: 0, behavior: 'auto' });
    if (!(await wait(randomInt(300, 550), epoch))) return false;

    while (isRunActive(epoch) && pass < CONFIG.deepReadMaxPasses) {
      if (Date.now() - startedAt >= CONFIG.deepReadMaxDurationMs) {
        addLog(`帖子 ${topicId} 深读达单帖时长上限，结束本帖`);
        break;
      }
      if (await abortIfGateDetected(epoch)) return false;

      pass += 1;
      if (pass % 5 === 0) {
        renewLockIfOwned();
      }

      const totalHeight = document.documentElement.scrollHeight;
      const step = Math.max(480, Math.floor(window.innerHeight * 0.85));
      const maxTop = Math.max(0, totalHeight - window.innerHeight);
      const nextTop = Math.min(maxTop, window.scrollY + step);
      window.scrollTo({ top: nextTop, behavior: 'auto' });
      updateStatus(`深读帖子 ${topicId}（第 ${pass} 屏）`);

      const atBottom = nextTop >= maxTop - 24;
      const pauseMs = atBottom
        ? CONFIG.deepReadLoadWaitMs
        : randomInt(CONFIG.deepReadStepMinMs, CONFIG.deepReadStepMaxMs);
      if (!(await wait(pauseMs, epoch))) return false;

      const updatedHeight = document.documentElement.scrollHeight;
      if (atBottom) {
        if (updatedHeight - totalHeight >= 40) {
          stagnantCount = 0;
        } else {
          stagnantCount += 1;
          if (stagnantCount >= 2) {
            break;
          }
        }
      } else {
        stagnantCount = 0;
      }
    }

    return isRunActive(epoch);
  }

  function computeJitteredWaitMs(baseWaitMs) {
    const min = Math.max(CONFIG.minReviewWaitMs, Math.round(baseWaitMs * CONFIG.waitJitterMinRatio));
    const max = Math.min(CONFIG.maxReviewWaitMs, Math.round(baseWaitMs * CONFIG.waitJitterMaxRatio));
    if (max <= min) return baseWaitMs;
    return randomInt(min, max);
  }

  async function goToList(epoch) {
    const target = isValidListUrl(state.listUrl) ? state.listUrl : pickListUrl();
    if (!target) {
      stop('缺少列表地址');
      return false;
    }
    if (state.listUrl !== target) {
      state.listUrl = target;
    }

    state.pendingTopicId = '';
    saveState();

    if (state.spaCycles >= CONFIG.spaCyclesBeforeReload) {
      state.spaCycles = 0;
      saveState();
      addLog(`已连续无刷新浏览 ${CONFIG.spaCyclesBeforeReload} 篇，执行整页刷新释放内存`);
      triggerHardNavigation(target);
      return false;
    }

    const switchedInSpa = await navigateToListInSpa(target, epoch);
    if (!isRunActive(epoch)) return false;
    if (switchedInSpa) {
      return true;
    }

    triggerHardNavigation(target);
    return false;
  }

  function getEffectiveSpaTimeoutMs() {
    return document.visibilityState === 'hidden'
      ? Math.max(CONFIG.spaNavigateTimeoutMs, CONFIG.hiddenSpaNavigateTimeoutMs)
      : CONFIG.spaNavigateTimeoutMs;
  }

  async function navigateToListInSpa(targetUrl, epoch) {
    let targetPath = getActiveListPath();
    try {
      targetPath = new URL(targetUrl, location.origin).pathname;
    } catch {
      targetPath = getActiveListPath();
    }
    if (!CONFIG.listPaths.some((p) => targetPath === p || targetPath.startsWith(`${p}/`))) {
      targetPath = getActiveListPath();
    }

    const timeoutMs = getEffectiveSpaTimeoutMs();
    const isAtTargetList = () => (
      !isTopicPage()
      && (location.pathname === targetPath || location.pathname.startsWith(`${targetPath}/`))
    );
    const waitArrival = (ms = timeoutMs) => waitFor(() => isAtTargetList() && hasMainOutletContent(), ms, epoch);

    const navLink = findListNavLink(targetPath);
    if (navLink) {
      try {
        navLink.click();
        if (await waitArrival()) return true;
      } catch {
        // 回退到下一策略
      }
    }

    try {
      const container = pageWindow.Discourse?.__container__;
      const router = container?.lookup?.('service:router');
      if (router && typeof router.transitionTo === 'function') {
        const routeNameMap = {
          '/unseen': 'discovery.unseen',
          '/new': 'discovery.new',
          '/unread': 'discovery.unread',
          '/latest': 'discovery.latest',
        };
        router.transitionTo(routeNameMap[targetPath] || targetPath);
        if (await waitArrival()) return true;
      }
    } catch {
      // 回退到 DiscourseURL
    }

    try {
      const discourseUrl = pageWindow.Discourse?.URL || pageWindow.require?.('discourse/lib/url')?.default;
      if (discourseUrl && typeof discourseUrl.routeTo === 'function') {
        discourseUrl.routeTo(targetPath);
        if (await waitArrival()) return true;
      }
    } catch {
      // 回退到原生链接委托
    }

    try {
      const outlet = document.querySelector('#main-outlet, .ember-application, body');
      if (outlet) {
        const tempLink = document.createElement('a');
        tempLink.href = targetPath;
        tempLink.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;pointer-events:none;';
        outlet.appendChild(tempLink);
        try {
          tempLink.click();
        } finally {
          tempLink.remove();
        }
        if (await waitArrival()) return true;
      }
    } catch {
      // 回退到 history.back
    }

    if (lastSpaListUrl && isValidListUrl(lastSpaListUrl) && isTopicPage() && window.history.length > 1) {
      try {
        window.history.back();
        if (await waitArrival(1500)) return true;
      } catch {
        // 回退到整页跳转
      }
    }

    return false;
  }

  function findListNavLink(targetPath) {
    const candidates = document.querySelectorAll(`a[href="${targetPath}"], a[href^="${targetPath}?"]`);
    for (const link of candidates) {
      if (isVisible(link)) return link;
    }
    return null;
  }

  function handleRecoverableFailure(reason, epoch, shouldReloadOnRetry = false, failedTopicId = '') {
    if (!isRunActive(epoch)) return;
    void (async () => {
      if (await abortIfGateDetected(epoch)) return;

      const targetFailedId = failedTopicId || state.pendingTopicId || getTopicId(location.href);
      if (targetFailedId) {
        const attempts = (failedTopicAttempts.get(targetFailedId) || 0) + 1;
        failedTopicAttempts.set(targetFailedId, attempts);
        if (attempts >= 2) {
          rememberSkipped(targetFailedId);
          addLog(`帖子 ${targetFailedId} 连续失败 ${attempts} 次，已加入跳过名单`);
        }
      }
      state.pendingTopicId = '';

      state.consecutiveFailures += 1;
      if (state.consecutiveFailures >= CONFIG.maxConsecutiveFailures) {
        state.consecutiveFailures = 0;
        enterAutoCooldown(`连续失败多次（${reason}）`, CONFIG.recoveryCooldownMs, true);
        return;
      }

      const exponent = Math.max(0, state.consecutiveFailures - 1);
      const baseDelay = Math.min(CONFIG.retryMaxDelayMs, CONFIG.retryBaseDelayMs * (2 ** exponent));
      const delayMs = Math.min(CONFIG.retryMaxDelayMs, baseDelay + randomInt(0, 2500));
      const waitSec = Math.round(delayMs / 1000);
      const message = `${reason}，${waitSec} 秒后第 ${state.consecutiveFailures} 次重试`;
      updateStatus(message);
      addLog(message);
      saveState();
      syncUi();

      scheduleRetry(delayMs, () => {
        if (shouldReloadOnRetry) {
          const target = state.listUrl || pickListUrl();
          if (target) {
            triggerHardNavigation(target);
            return;
          }
        }
        void run();
      }, epoch);
    })();
  }

  function getActiveListPath() {
    if (state.listMode === 'auto') {
      return CONFIG.autoListPaths[state.listPathIndex] || CONFIG.autoListPaths[0];
    }
    return state.listMode;
  }

  function pickListUrl() {
    const path = getActiveListPath() || '/unseen';
    return new URL(path, location.origin).href;
  }

  function isValidListUrl(url) {
    try {
      const parsed = new URL(url, location.origin);
      if (parsed.origin !== location.origin) return false;
      return CONFIG.listPaths.some((path) => parsed.pathname === path || parsed.pathname.startsWith(`${path}/`));
    } catch {
      return false;
    }
  }

  function isListPage() {
    const allowedPaths = state.listMode === 'auto' ? CONFIG.autoListPaths : [state.listMode];
    return allowedPaths.some((path) => location.pathname === path || location.pathname.startsWith(`${path}/`));
  }

  function isTopicPage() {
    return Boolean(getTopicId(location.href));
  }

  function collectTopicLinks() {
    const candidates = queryTopicLinks().filter((link) => {
      const id = getTopicId(link.href);
      return id && !visited.has(id) && !isTopicSkipped(id);
    });
    const unreadPreferred = candidates.filter((link) => {
      const row = link.closest('tr.topic-list-item, .topic-list-item');
      return !row || !row.classList.contains('visited');
    });
    return unreadPreferred.length > 0 ? unreadPreferred : candidates;
  }

  function queryTopicLinks() {
    const unique = new Map();
    for (const selector of TOPIC_LINK_SELECTORS) {
      for (const link of document.querySelectorAll(selector)) {
        if (!isVisible(link)) continue;
        if (link.closest && link.closest(NON_LIST_CONTAINER_SELECTOR)) continue;
        const id = getTopicId(link.href);
        if (!id || unique.has(id)) continue;
        unique.set(id, link);
      }
      if (unique.size > 0) break;
    }
    return [...unique.values()];
  }

  function getTopicId(url) {
    try {
      const parsed = new URL(url, location.origin);
      if (parsed.origin !== location.origin) return '';
      const match = parsed.pathname.match(/^\/t\/[^/]+\/(\d+)(?:\/|$)/);
      return match ? match[1] : '';
    } catch {
      return '';
    }
  }

  function isVisible(el) {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
  }

  function rememberVisited(topicId) {
    visited.delete(topicId);
    visited.add(topicId);
    while (visited.size > CONFIG.maxVisited) {
      const oldest = visited.values().next().value;
      visited.delete(oldest);
    }
    saveJson(KEY_VISITED, [...visited]);
  }

  function loadSkippedTopics() {
    const raw = loadJson(KEY_SKIPPED, {});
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

  function isTopicSkipped(topicId) {
    const until = skippedTopics[topicId];
    if (!until) return false;
    if (until <= Date.now()) {
      delete skippedTopics[topicId];
      saveJson(KEY_SKIPPED, skippedTopics);
      return false;
    }
    return true;
  }

  function rememberSkipped(topicId) {
    skippedTopics[topicId] = Date.now() + CONFIG.skippedTtlMs;
    saveJson(KEY_SKIPPED, skippedTopics);
  }

  function stop(reason = '') {
    bumpRunEpoch();
    stopGateAutoClick();
    releaseLockIfOwned();
    standbyByLock = false;
    navigationInFlight = false;
    state.running = false;
    state.pendingTopicId = '';
    state.cooldownUntil = 0;
    state.cooldownReason = '';
    state.waitingGateReason = '';
    if (reason) {
      state.lastStopReason = reason;
      state.statusText = `已停止：${reason}`;
      addLog(`停止：${reason}`);
    } else {
      state.lastStopReason = '';
      state.statusText = `已暂停，随时可继续 | 已浏览 ${state.totalViewed} 篇`;
      addLog('手动暂停');
    }
    saveState();
    syncUi();
  }

  function start() {
    bumpRunEpoch();
    stopGateAutoClick();
    navigationInFlight = false;
    standbyByLock = false;
    state.listSweepTriedCount = 0;
    state.sameTopicRepeatCount = 0;
    state.lastCountedTopicId = '';
    state.running = true;
    state.consecutiveFailures = 0;
    state.topicsSinceRest = 0;
    state.cooldownUntil = 0;
    state.cooldownReason = '';
    state.waitingGateReason = '';
    state.lastStopReason = '';
    state.listUrl = pickListUrl();
    state.statusText = `运行中，准备开始 | 已浏览 ${state.totalViewed} 篇`;
    addLog('开始自动浏览');
    saveState();
    syncUi();
    void run();
  }

  function resetCache() {
    visited.clear();
    failedTopicAttempts.clear();
    lastSpaListUrl = '';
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
    saveJson(KEY_VISITED, []);
    saveJson(KEY_SKIPPED, {});
    saveState();
    syncUi();
  }

  function setListMode(mode) {
    const validModes = ['auto', ...CONFIG.listPaths];
    if (!validModes.includes(mode) || mode === state.listMode) return;
    state.listMode = mode;
    state.listPathIndex = 0;
    state.listSweepTriedCount = 0;
    state.listUrl = pickListUrl();
    const label = mode === 'auto' ? '智能轮换' : mode;
    updateStatus(`列表模式已切换为 ${label}`);
    addLog(`列表模式切换：${label}`);
    saveState();
    syncUi();
  }

  function setDeepRead(enabled) {
    const next = Boolean(enabled);
    if (next === state.deepRead) return;
    state.deepRead = next;
    const text = next ? '已开启长帖深读（连续下拉刷楼层）' : '已关闭长帖深读';
    updateStatus(text);
    addLog(text);
    saveState();
    syncUi();
  }

  function setReviewWaitMs(rawValue) {
    const parsedSeconds = Number.parseInt(String(rawValue), 10);
    const nextValue = Number.isFinite(parsedSeconds)
      ? clamp(parsedSeconds * 1000, CONFIG.minReviewWaitMs, CONFIG.maxReviewWaitMs)
      : state.reviewWaitMs;
    if (nextValue === state.reviewWaitMs) return;
    state.reviewWaitMs = nextValue;
    updateStatus(`停留时间已设置为 ${formatWaitMs(nextValue)}`);
    saveState();
    syncUi();
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState();
    applyTheme();
    syncUi();
  }

  function getCurrentVersion() {
    if (typeof GM_info !== 'undefined' && GM_info?.script?.version) {
      return String(GM_info.script.version).trim();
    }
    return CONFIG.version;
  }

  function parseUserscriptMeta(sourceText) {
    if (typeof sourceText !== 'string') return null;
    const blockMatch = sourceText.match(/\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/);
    if (!blockMatch) return null;

    const meta = { version: '', description: '' };
    for (const line of blockMatch[1].split(/\r?\n/)) {
      const verMatch = line.match(/^\s*\/\/\s*@version\s+(.+?)\s*$/);
      if (verMatch && !meta.version) {
        meta.version = verMatch[1].trim();
        continue;
      }
      const descMatch = line.match(/^\s*\/\/\s*@description\s+(.+?)\s*$/);
      if (descMatch && !meta.description) {
        meta.description = descMatch[1].trim();
      }
    }
    return meta.version ? meta : null;
  }

  function compareVersions(a, b) {
    const normalize = (v) => String(v || '')
      .replace(/^v/i, '')
      .split('.')
      .map((part) => {
        const num = Number.parseInt(part, 10);
        return Number.isFinite(num) ? num : 0;
      });
    const partsA = normalize(a);
    const partsB = normalize(b);
    const len = Math.max(partsA.length, partsB.length);
    for (let i = 0; i < len; i += 1) {
      const numA = partsA[i] || 0;
      const numB = partsB[i] || 0;
      if (numA > numB) return 1;
      if (numA < numB) return -1;
    }
    return 0;
  }

  function fetchRemoteText(url, timeoutMs) {
    if (typeof GM_xmlhttpRequest === 'function') {
      return new Promise((resolve, reject) => {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          timeout: timeoutMs,
          headers: { 'Cache-Control': 'no-cache' },
          onload(res) {
            if (res.status >= 200 && res.status < 300 && typeof res.responseText === 'string') {
              resolve(res.responseText);
            } else {
              reject(new Error(`HTTP ${res.status || '错误'}`));
            }
          },
          onerror() {
            reject(new Error('网络请求失败'));
          },
          ontimeout() {
            reject(new Error('请求超时'));
          },
        });
      });
    }

    if (typeof fetch === 'function') {
      return fetch(url, { cache: 'no-store' }).then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      });
    }

    return Promise.reject(new Error('当前环境不支持网络请求'));
  }

  async function fetchLatestRemoteMeta() {
    let lastError = null;
    for (const baseUrl of CONFIG.updateCheckUrls) {
      const separator = baseUrl.includes('?') ? '&' : '?';
      const url = `${baseUrl}${separator}t=${Date.now()}`;
      try {
        const text = await fetchRemoteText(url, CONFIG.updateCheckTimeoutMs);
        const meta = parseUserscriptMeta(text);
        if (meta && meta.version) return meta;
        lastError = new Error('未识别到远程脚本版本号');
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('检查更新失败');
  }

  function scheduleAutoUpdateCheck() {
    const elapsed = Date.now() - state.lastUpdateCheckAt;
    if (elapsed < CONFIG.updateCheckIntervalMs) return;
    setTimeout(() => {
      void checkForUpdates({ manual: false });
    }, 3500);
  }

  async function checkForUpdates({ manual = false } = {}) {
    if (checkingUpdate) return;
    checkingUpdate = true;
    if (manual) {
      updateFeedback = { kind: 'info', text: '正在检查更新...' };
      syncUi();
    }

    try {
      const currentVersion = getCurrentVersion();
      const remoteMeta = await fetchLatestRemoteMeta();
      state.lastUpdateCheckAt = Date.now();
      saveState();

      const cmp = compareVersions(remoteMeta.version, currentVersion);
      if (cmp > 0) {
        availableUpdate = {
          version: remoteMeta.version,
          currentVersion,
          description: remoteMeta.description,
        };
        if (manual || state.ignoredUpdateVersion !== remoteMeta.version) {
          updateFeedback = {
            kind: 'available',
            text: `发现新版本 v${remoteMeta.version}（当前 v${currentVersion}），是否立即更新？`,
          };
          addLog(`发现新版本 v${remoteMeta.version}`);
        } else {
          updateFeedback = null;
        }
      } else {
        availableUpdate = null;
        if (manual) {
          const text = cmp === 0
            ? `当前已是最新版本 v${currentVersion}`
            : `当前版本 v${currentVersion}（远程 v${remoteMeta.version}）`;
          updateFeedback = { kind: 'latest', text };
          addLog(text);
        } else {
          updateFeedback = null;
        }
      }
    } catch (error) {
      if (manual) {
        const reason = error && error.message ? error.message : '网络异常';
        updateFeedback = { kind: 'error', text: `检查更新失败：${reason}` };
        addLog(`检查更新失败：${reason}`);
      }
    } finally {
      checkingUpdate = false;
      syncUi();
    }
  }

  function applyUpdate() {
    if (!availableUpdate) return;
    const targetUrl = CONFIG.downloadUrl;
    if (typeof GM_openInTab === 'function') {
      GM_openInTab(targetUrl, { active: true, insert: true });
    } else {
      window.open(targetUrl, '_blank', 'noopener');
    }
    addLog(`已打开 v${availableUpdate.version} 安装页`);
    updateFeedback = {
      kind: 'info',
      text: `已打开 v${availableUpdate.version} 更新页，请在脚本管理器中确认安装后刷新页面`,
    };
    syncUi();
  }

  function dismissUpdate() {
    if (availableUpdate) {
      state.ignoredUpdateVersion = availableUpdate.version;
      saveState();
      addLog(`暂缓更新至 v${availableUpdate.version}`);
    }
    updateFeedback = null;
    syncUi();
  }

  function addLog(message) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const entry = `${hh}:${mm}:${ss} ${message}`;
    state.logs.push(entry);
    while (state.logs.length > CONFIG.maxLogs) {
      state.logs.shift();
    }
    saveState();
    renderLogs();
  }

  function renderLogs() {
    if (!logsEl) return;
    if (!state.logs || state.logs.length === 0) {
      logsEl.textContent = '暂无运行日志';
      return;
    }
    logsEl.textContent = state.logs.slice(-4).join('\n');
  }

  function syncUi() {
    if (!panel) return;

    if (toggleBtnEl) toggleBtnEl.textContent = state.running ? '停止' : '开始';
    if (totalEl) totalEl.textContent = String(state.totalViewed);
    if (visitedEl) visitedEl.textContent = String(visited.size);
    if (waitInputEl) waitInputEl.value = String(Math.round(state.reviewWaitMs / 1000));
    if (listModeEl) listModeEl.value = state.listMode;
    if (deepReadToggleEl) deepReadToggleEl.checked = Boolean(state.deepRead);
    if (waitHintEl) {
      waitHintEl.textContent = `当前基准 ${formatWaitMs(state.reviewWaitMs)}（实际含随机防风控浮动）`;
    }
    if (themeToggleEl) themeToggleEl.textContent = state.theme === 'dark' ? '切到浅色' : '切到深色';
    if (collapseToggleEl) {
      collapseToggleEl.textContent = state.collapsed ? '展开' : '折叠';
      collapseToggleEl.setAttribute('aria-expanded', String(!state.collapsed));
    }
    if (versionLabelEl) {
      versionLabelEl.textContent = `当前版本 v${getCurrentVersion()}`;
    }
    if (checkUpdateBtnEl) {
      checkUpdateBtnEl.disabled = checkingUpdate;
      checkUpdateBtnEl.textContent = checkingUpdate ? '检测中...' : '检查更新';
    }
    if (updateBannerEl && updateTextEl) {
      const showBanner = Boolean(updateFeedback && updateFeedback.text);
      updateBannerEl.hidden = !showBanner;
      if (showBanner) {
        updateTextEl.textContent = updateFeedback.text;
        const showChoices = updateFeedback.kind === 'available' && Boolean(availableUpdate);
        if (updateApplyBtnEl) updateApplyBtnEl.hidden = !showChoices;
        if (updateDismissBtnEl) {
          updateDismissBtnEl.hidden = !showChoices && updateFeedback.kind === 'info';
          updateDismissBtnEl.textContent = showChoices ? '暂不更新' : '关闭';
        }
      }
    }

    const fallbackStatus = state.running
      ? standbyByLock
        ? '待命中：其他标签页正在执行自动浏览'
        : state.waitingGateReason
          ? `暂停等待：${state.waitingGateReason}`
          : state.cooldownUntil > Date.now()
            ? `${state.cooldownReason || '冷却等待中'}，稍后自动恢复`
            : `运行中，等待下一篇 | 已浏览 ${state.totalViewed} 篇`
      : state.lastStopReason
        ? `已停止：${state.lastStopReason}`
        : `已暂停，随时可继续 | 已浏览 ${state.totalViewed} 篇`;
    if (statusEl) {
      statusEl.textContent = state.statusText || fallbackStatus;
    }
    renderLogs();
  }

  function updateStatus(text) {
    state.statusText = text;
    if (statusEl) statusEl.textContent = text;
  }

  function createPanel() {
    if (document.getElementById(CONFIG.panelId)) return null;

    const wrap = document.createElement('div');
    wrap.id = CONFIG.panelId;
    wrap.setAttribute('data-theme', state.theme);
    wrap.innerHTML = `
      <style>
        #${CONFIG.panelId} {
          --panel-bg: rgba(17, 24, 39, 0.96);
          --panel-bg-soft: rgba(30, 41, 59, 0.82);
          --panel-text: #e5eef9;
          --panel-muted: #95a3b8;
          --panel-border: rgba(148, 163, 184, 0.2);
          --panel-accent: #7dd3fc;
          --panel-accent-strong: #38bdf8;
          --panel-button-text: #08111f;
          --panel-input-bg: rgba(15, 23, 42, 0.72);
          --panel-shadow: 0 20px 45px rgba(2, 8, 23, 0.38);
          position: fixed;
          right: 16px;
          bottom: 16px;
          z-index: ${CONFIG.uiZIndex};
          width: min(320px, calc(100vw - 24px));
          max-width: calc(100vw - ${CONFIG.panelViewportGapPx * 2}px);
          color: var(--panel-text);
          background:
            linear-gradient(180deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0)),
            var(--panel-bg);
          border: 1px solid var(--panel-border);
          border-radius: 8px;
          box-shadow: var(--panel-shadow);
          overflow: hidden;
          font: 13px/1.5 "Segoe UI", "Microsoft YaHei", sans-serif;
          backdrop-filter: blur(16px);
          max-height: calc(100vh - ${CONFIG.panelViewportGapPx * 2}px);
        }
        #${CONFIG.panelId}[data-dragging="true"] {
          cursor: grabbing;
        }
        #${CONFIG.panelId}[data-collapsed="true"] {
          width: min(260px, calc(100vw - 24px));
        }
        #${CONFIG.panelId}[data-theme="light"] {
          --panel-bg: rgba(248, 250, 252, 0.96);
          --panel-bg-soft: rgba(226, 232, 240, 0.9);
          --panel-text: #102033;
          --panel-muted: #4b5e77;
          --panel-border: rgba(15, 23, 42, 0.1);
          --panel-accent: #0f766e;
          --panel-accent-strong: #0d9488;
          --panel-button-text: #f8fafc;
          --panel-input-bg: rgba(255, 255, 255, 0.88);
          --panel-shadow: 0 18px 38px rgba(15, 23, 42, 0.12);
        }
        #${CONFIG.panelId} * {
          box-sizing: border-box;
        }
        #${CONFIG.panelId} .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 14px 14px 10px;
          cursor: grab;
          touch-action: none;
          user-select: none;
        }
        #${CONFIG.panelId} .header-actions {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-shrink: 0;
        }
        #${CONFIG.panelId} .title {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        #${CONFIG.panelId} .title strong {
          font-size: 14px;
          font-weight: 700;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${CONFIG.panelId} .title span {
          color: var(--panel-muted);
          font-size: 11px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        #${CONFIG.panelId} .theme-btn,
        #${CONFIG.panelId} .collapse-btn {
          border: 1px solid var(--panel-border);
          background: var(--panel-bg-soft);
          color: var(--panel-text);
          border-radius: 6px;
          padding: 6px 10px;
          cursor: pointer;
          white-space: nowrap;
          line-height: 1.2;
        }
        #${CONFIG.panelId}[data-collapsed="true"] .header {
          padding: 10px 12px;
        }
        #${CONFIG.panelId}[data-collapsed="true"] .title span {
          display: none;
        }
        #${CONFIG.panelId} .body {
          display: block;
          max-height: calc(100vh - 72px);
          overflow: auto;
          overscroll-behavior: contain;
        }
        #${CONFIG.panelId}[data-collapsed="true"] .body {
          display: none;
        }
        #${CONFIG.panelId} .grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
          padding: 0 14px 12px;
        }
        #${CONFIG.panelId} .metric {
          background: var(--panel-bg-soft);
          border: 1px solid var(--panel-border);
          border-radius: 6px;
          padding: 10px 12px;
          min-height: 78px;
        }
        #${CONFIG.panelId} .metric-label {
          font-size: 11px;
          color: var(--panel-muted);
        }
        #${CONFIG.panelId} .metric-value {
          margin-top: 8px;
          font-size: 24px;
          font-weight: 700;
          color: var(--panel-accent);
        }
        #${CONFIG.panelId} .section {
          padding: 0 14px 12px;
        }
        #${CONFIG.panelId} .section-card {
          background: var(--panel-bg-soft);
          border: 1px solid var(--panel-border);
          border-radius: 6px;
          padding: 12px;
        }
        #${CONFIG.panelId} .section-title {
          font-size: 11px;
          color: var(--panel-muted);
          margin-bottom: 8px;
        }
        #${CONFIG.panelId} .status {
          min-height: 34px;
          word-break: break-word;
        }
        #${CONFIG.panelId} .log-list {
          margin-top: 8px;
          padding-top: 8px;
          border-top: 1px solid var(--panel-border);
          font-size: 11px;
          line-height: 1.45;
          color: var(--panel-muted);
          white-space: pre-line;
          word-break: break-word;
        }
        #${CONFIG.panelId} .field-row {
          display: grid;
          grid-template-columns: 1fr auto;
          gap: 10px;
          align-items: center;
        }
        #${CONFIG.panelId} .field-row + .field-row {
          margin-top: 8px;
        }
        #${CONFIG.panelId} label {
          font-size: 12px;
          color: var(--panel-text);
        }
        #${CONFIG.panelId} input[type="number"],
        #${CONFIG.panelId} select {
          border: 1px solid var(--panel-border);
          border-radius: 6px;
          background: var(--panel-input-bg);
          color: var(--panel-text);
          padding: 8px 10px;
          outline: none;
        }
        #${CONFIG.panelId} input[type="number"] {
          width: 84px;
        }
        #${CONFIG.panelId} select {
          max-width: 162px;
          font-size: 12px;
        }
        #${CONFIG.panelId} input[type="checkbox"] {
          width: 16px;
          height: 16px;
          accent-color: var(--panel-accent-strong);
          cursor: pointer;
        }
        #${CONFIG.panelId} input[type="number"]:focus,
        #${CONFIG.panelId} select:focus {
          border-color: var(--panel-accent-strong);
          box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.14);
        }
        #${CONFIG.panelId}[data-theme="light"] input[type="number"]:focus,
        #${CONFIG.panelId}[data-theme="light"] select:focus {
          box-shadow: 0 0 0 2px rgba(13, 148, 136, 0.14);
        }
        #${CONFIG.panelId} .hint {
          margin-top: 8px;
          font-size: 11px;
          color: var(--panel-muted);
        }
        #${CONFIG.panelId} .actions {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px;
          padding: 0 14px 10px;
        }
        #${CONFIG.panelId} .update-banner {
          margin: 0 14px 12px;
          padding: 10px 12px;
          border-radius: 6px;
          background: var(--panel-bg-soft);
          border: 1px solid var(--panel-accent-strong);
        }
        #${CONFIG.panelId} .update-text {
          font-size: 12px;
          line-height: 1.45;
          word-break: break-word;
        }
        #${CONFIG.panelId} .update-actions {
          display: flex;
          gap: 8px;
          margin-top: 8px;
        }
        #${CONFIG.panelId} .update-btn {
          flex: 1;
          border: 1px solid var(--panel-border);
          border-radius: 6px;
          padding: 6px 10px;
          cursor: pointer;
          font-size: 12px;
          font-weight: 600;
          background: var(--panel-bg);
          color: var(--panel-text);
        }
        #${CONFIG.panelId} .update-btn.primary {
          border: 0;
          background: linear-gradient(135deg, var(--panel-accent), var(--panel-accent-strong));
          color: var(--panel-button-text);
        }
        #${CONFIG.panelId} .footer-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 0 14px 14px;
          font-size: 11px;
          color: var(--panel-muted);
        }
        #${CONFIG.panelId} .link-btn {
          border: 1px solid var(--panel-border);
          background: var(--panel-bg-soft);
          color: var(--panel-text);
          border-radius: 6px;
          padding: 4px 8px;
          cursor: pointer;
          font-size: 11px;
          white-space: nowrap;
        }
        #${CONFIG.panelId} .link-btn:disabled {
          opacity: 0.6;
          cursor: wait;
        }
        #${CONFIG.panelId} .action-btn {
          border: 0;
          border-radius: 6px;
          padding: 10px 12px;
          cursor: pointer;
          font-weight: 700;
        }
        #${CONFIG.panelId} .action-btn.primary {
          background: linear-gradient(135deg, var(--panel-accent), var(--panel-accent-strong));
          color: var(--panel-button-text);
        }
        #${CONFIG.panelId} .action-btn.secondary {
          background: var(--panel-bg-soft);
          color: var(--panel-text);
          border: 1px solid var(--panel-border);
        }
      </style>
      <div class="header">
        <div class="title">
          <strong>Linux.do 浏览看板</strong>
          <span>自动打开未浏览帖子并停留</span>
        </div>
        <div class="header-actions">
          <button class="collapse-btn" data-role="collapse" type="button" aria-expanded="true">折叠</button>
          <button class="theme-btn" data-role="theme" type="button">切换主题</button>
        </div>
      </div>
      <div class="body" data-role="panel-body">
        <div class="grid">
          <div class="metric">
            <div class="metric-label">累计浏览</div>
            <div class="metric-value" data-role="total-viewed">0</div>
          </div>
          <div class="metric">
            <div class="metric-label">已记录帖子</div>
            <div class="metric-value" data-role="visited-count">0</div>
          </div>
        </div>
        <div class="section">
          <div class="section-card">
            <div class="section-title">运行状态</div>
            <div class="status" data-role="status">空闲</div>
            <div class="log-list" data-role="logs">暂无运行日志</div>
          </div>
        </div>
        <div class="section">
          <div class="section-card">
            <div class="section-title">自动化设置</div>
            <div class="field-row">
              <label for="ld-auto-reader-wait">每篇停留秒数</label>
              <input id="ld-auto-reader-wait" data-role="wait-input" type="number" min="${CONFIG.minReviewWaitMs / 1000}" max="${CONFIG.maxReviewWaitMs / 1000}" step="1" />
            </div>
            <div class="field-row">
              <label for="ld-auto-reader-mode">列表扫描模式</label>
              <select id="ld-auto-reader-mode" data-role="list-mode">
                <option value="auto">智能轮换</option>
                <option value="/unseen">仅未浏览 (/unseen)</option>
                <option value="/new">仅新帖 (/new)</option>
                <option value="/unread">仅未读 (/unread)</option>
                <option value="/latest">仅最新 (/latest)</option>
              </select>
            </div>
            <div class="field-row">
              <label for="ld-auto-reader-deep-read">长帖深读（连续刷楼层）</label>
              <input id="ld-auto-reader-deep-read" data-role="deep-read" type="checkbox" />
            </div>
            <div class="hint" data-role="wait-hint"></div>
          </div>
        </div>
        <div class="update-banner" data-role="update-banner" hidden>
          <div class="update-text" data-role="update-text"></div>
          <div class="update-actions">
            <button class="update-btn primary" data-role="update-apply" type="button">立即更新</button>
            <button class="update-btn" data-role="update-dismiss" type="button">暂不更新</button>
          </div>
        </div>
        <div class="actions">
          <button class="action-btn primary" data-role="toggle" type="button">开始</button>
          <button class="action-btn secondary" data-role="reset" type="button">重置</button>
        </div>
        <div class="footer-bar">
          <span data-role="version-label">当前版本 v${CONFIG.version}</span>
          <button class="link-btn" data-role="check-update" type="button">检查更新</button>
        </div>
      </div>
    `;

    document.documentElement.appendChild(wrap);
    return wrap;
  }

  function cacheUiRefs() {
    toggleBtnEl = panel.querySelector('[data-role="toggle"]');
    statusEl = panel.querySelector('[data-role="status"]');
    logsEl = panel.querySelector('[data-role="logs"]');
    totalEl = panel.querySelector('[data-role="total-viewed"]');
    visitedEl = panel.querySelector('[data-role="visited-count"]');
    waitInputEl = panel.querySelector('[data-role="wait-input"]');
    waitHintEl = panel.querySelector('[data-role="wait-hint"]');
    listModeEl = panel.querySelector('[data-role="list-mode"]');
    deepReadToggleEl = panel.querySelector('[data-role="deep-read"]');
    themeToggleEl = panel.querySelector('[data-role="theme"]');
    collapseToggleEl = panel.querySelector('[data-role="collapse"]');
    checkUpdateBtnEl = panel.querySelector('[data-role="check-update"]');
    versionLabelEl = panel.querySelector('[data-role="version-label"]');
    updateBannerEl = panel.querySelector('[data-role="update-banner"]');
    updateTextEl = panel.querySelector('[data-role="update-text"]');
    updateApplyBtnEl = panel.querySelector('[data-role="update-apply"]');
    updateDismissBtnEl = panel.querySelector('[data-role="update-dismiss"]');
    panelBodyEl = panel.querySelector('[data-role="panel-body"]');
  }

  function bindUiEvents() {
    toggleBtnEl.addEventListener('click', () => {
      if (state.running) {
        stop();
      } else {
        start();
      }
    });

    panel.querySelector('[data-role="reset"]').addEventListener('click', () => {
      resetCache();
    });

    themeToggleEl.addEventListener('click', () => {
      toggleTheme();
    });

    collapseToggleEl.addEventListener('click', () => {
      togglePanelCollapsed();
    });

    if (checkUpdateBtnEl) {
      checkUpdateBtnEl.addEventListener('click', () => {
        void checkForUpdates({ manual: true });
      });
    }

    if (updateApplyBtnEl) {
      updateApplyBtnEl.addEventListener('click', () => {
        applyUpdate();
      });
    }

    if (updateDismissBtnEl) {
      updateDismissBtnEl.addEventListener('click', () => {
        dismissUpdate();
      });
    }

    waitInputEl.addEventListener('change', () => {
      setReviewWaitMs(waitInputEl.value);
    });

    waitInputEl.addEventListener('blur', () => {
      setReviewWaitMs(waitInputEl.value);
    });

    if (listModeEl) {
      listModeEl.addEventListener('change', () => {
        setListMode(listModeEl.value);
      });
    }

    if (deepReadToggleEl) {
      deepReadToggleEl.addEventListener('change', () => {
        setDeepRead(deepReadToggleEl.checked);
      });
    }

    bindPanelDrag();
  }

  function applyTheme() {
    if (!panel) return;
    panel.setAttribute('data-theme', state.theme);
  }

  function togglePanelCollapsed() {
    state.collapsed = !state.collapsed;
    saveState();
    applyPanelCollapsed();
    syncUi();
    requestAnimationFrame(keepPanelInViewport);
  }

  function applyPanelCollapsed() {
    if (!panel) return;
    panel.setAttribute('data-collapsed', String(state.collapsed));
    if (panelBodyEl) panelBodyEl.hidden = state.collapsed;
  }

  function bindPanelDrag() {
    const handle = panel.querySelector('.header');
    if (!handle) return;

    let drag = null;

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || shouldIgnoreDragTarget(event.target)) return;

      const rect = panel.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
      };

      panel.setAttribute('data-dragging', 'true');
      setPanelFixedPosition(rect.left, rect.top);
      if (handle.setPointerCapture) handle.setPointerCapture(event.pointerId);
      event.preventDefault();
    });

    const movePanel = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const next = constrainPanelPosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
      setPanelFixedPosition(next.left, next.top);
      event.preventDefault();
    };

    const finishDrag = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;

      const rect = panel.getBoundingClientRect();
      state.panelPosition = constrainPanelPosition(rect.left, rect.top);
      saveState();
      setPanelFixedPosition(state.panelPosition.left, state.panelPosition.top);

      panel.removeAttribute('data-dragging');
      if (handle.releasePointerCapture) handle.releasePointerCapture(event.pointerId);
      drag = null;
    };

    handle.addEventListener('pointermove', movePanel);
    handle.addEventListener('pointerup', finishDrag);
    handle.addEventListener('pointercancel', finishDrag);
    window.addEventListener('pointermove', movePanel);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
  }

  function shouldIgnoreDragTarget(target) {
    return Boolean(target && target.closest && target.closest('button, input, textarea, select, a, label'));
  }

  function applyPanelPosition() {
    if (!panel || !isValidPanelPosition(state.panelPosition)) {
      setDefaultPanelPosition();
      return;
    }
    const next = constrainPanelPosition(state.panelPosition.left, state.panelPosition.top);
    state.panelPosition = next;
    setPanelFixedPosition(next.left, next.top);
    saveState();
  }

  function keepPanelInViewport() {
    if (!panel || !isValidPanelPosition(state.panelPosition)) return;
    const rect = panel.getBoundingClientRect();
    const next = constrainPanelPosition(rect.left, rect.top);
    setPanelFixedPosition(next.left, next.top);
    state.panelPosition = next;
    saveState();
  }

  function setPanelFixedPosition(left, top) {
    panel.style.left = `${Math.round(left)}px`;
    panel.style.top = `${Math.round(top)}px`;
    panel.style.right = 'auto';
    panel.style.bottom = 'auto';
  }

  function setDefaultPanelPosition() {
    if (!panel) return;
    panel.style.right = '16px';
    panel.style.bottom = '16px';
    panel.style.left = 'auto';
    panel.style.top = 'auto';
  }

  function constrainPanelPosition(left, top) {
    const gap = CONFIG.panelViewportGapPx;
    const rect = panel.getBoundingClientRect();
    const maxLeft = Math.max(gap, window.innerWidth - rect.width - gap);
    const maxTop = Math.max(gap, window.innerHeight - rect.height - gap);

    return {
      left: Math.round(clamp(left, gap, maxLeft)),
      top: Math.round(clamp(top, gap, maxTop)),
    };
  }

  function isValidPanelPosition(position) {
    return Boolean(
      position
        && typeof position.left === 'number'
        && typeof position.top === 'number'
        && Number.isFinite(position.left)
        && Number.isFinite(position.top),
    );
  }

  function formatWaitMs(ms) {
    return `${Math.round(ms / 1000)} 秒`;
  }

  function randomInt(min, max) {
    const low = Math.ceil(min);
    const high = Math.floor(max);
    if (high <= low) return low;
    return Math.floor(Math.random() * (high - low + 1)) + low;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function saveState() {
    saveJson(KEY_STATE, state);
  }

  function loadJson(key, fallback) {
    try {
      const raw = storage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function saveJson(key, value) {
    storage.setItem(key, JSON.stringify(value));
  }

  function createStorage() {
    const candidates = [window.localStorage, window.sessionStorage];
    for (const candidate of candidates) {
      try {
        const probe = '__ld_auto_reader_probe__';
        candidate.setItem(probe, '1');
        candidate.removeItem(probe);
        return candidate;
      } catch {
        continue;
      }
    }

    const memory = new Map();
    return {
      getItem(key) {
        return memory.has(key) ? memory.get(key) : null;
      },
      setItem(key, value) {
        memory.set(key, String(value));
      },
      removeItem(key) {
        memory.delete(key);
      },
    };
  }

  function wait(ms, epoch = runEpoch) {
    if (!isRunActive(epoch)) return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timerId);
        activeWaitCancels.delete(onCancel);
        resolve(ok);
      };
      const onCancel = () => finish(false);

      activeWaitCancels.add(onCancel);
      const timerId = setTimeout(() => finish(isRunActive(epoch)), ms);
    });
  }

  function waitFor(predicate, timeoutMs, epoch = runEpoch) {
    try {
      if (predicate()) return Promise.resolve(true);
    } catch {
      // 忽略瞬时 DOM 检查异常
    }
    if (!isRunActive(epoch)) return Promise.resolve(false);

    return new Promise((resolve) => {
      let settled = false;
      let observer = null;
      let pollId = null;
      let timeoutId = null;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (observer) observer.disconnect();
        document.removeEventListener('ld-auto-reader-route', check);
        if (pollId !== null) clearInterval(pollId);
        if (timeoutId !== null) clearTimeout(timeoutId);
        activeWaitCancels.delete(onCancel);
        resolve(result);
      };
      const onCancel = () => finish(false);

      const check = () => {
        if (!isRunActive(epoch)) {
          finish(false);
          return false;
        }
        try {
          if (predicate()) {
            finish(true);
            return true;
          }
        } catch {
          // 忽略瞬时 DOM 检查异常
        }
        return false;
      };

      activeWaitCancels.add(onCancel);
      document.addEventListener('ld-auto-reader-route', check);
      if (typeof MutationObserver === 'function' && document.documentElement) {
        observer = new MutationObserver(check);
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }

      pollId = setInterval(check, 500);
      timeoutId = setTimeout(() => {
        if (!check()) finish(false);
      }, timeoutMs);
    });
  }
})();
