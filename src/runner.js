import { createTopGateBridge } from './cf-helper.js';
import {
  createDiscourseNavigator,
  detectGateState,
  hasMainOutletContent,
  isListPage,
  isTopicPage,
  isValidListUrl,
  pickListUrl,
} from './discourse.js';
import { createLockManager } from './lock.js';
import { CONFIG, KEY_LOCK, KEY_STATE, KEY_TAB_ACTIVE, LOCK_RESOURCE_NAME } from './meta.js';
import { createPanelController } from './panel.js';
import { createSafeStorage, createStore, loadJson } from './storage.js';
import { createUpdater, getCurrentVersion } from './updater.js';
import { clamp, formatWaitMs, randomInt, wait, waitFor } from './utils.js';

const hookedHistories = new WeakSet();

export function createRunnerController(pageWindow, deps = {}) {
  const win = deps.win || (typeof window !== 'undefined' ? window : pageWindow);
  const doc = deps.doc || pageWindow.document || (typeof document !== 'undefined' ? document : null);
  const loc = deps.loc || pageWindow.location || (typeof location !== 'undefined' ? location : { href: '' });

  const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const storage = deps.storage || createSafeStorage(pageWindow);
  const store = deps.store || createStore({ storage, isValidListUrl });
  const { state, saveState, appendLog, reloadFromStorage, rememberSkipped, failedTopicAttempts, resetAll } = store;

  const lockManager = deps.lockManager || createLockManager({
    storage,
    tabId: TAB_ID,
    lockKey: KEY_LOCK,
    resourceName: LOCK_RESOURCE_NAME,
    ttlMs: CONFIG.lockTtlMs,
    nav: pageWindow.navigator || (typeof navigator !== 'undefined' ? navigator : null),
  });

  let busy = false;
  let runEpoch = 0;
  let retryTimerId = null;
  let retryDeadline = 0;
  let watchdogTimerId = null;
  let navigationInFlight = false;
  let lastObservedHref = loc.href || '';
  let lastSpaListUrl = '';
  let standbyByLock = false;
  let pausedByHidden = false;
  let watchersInstalled = false;
  let tabActiveFallback = false;
  const activeWaitCancels = new Set();

  function isTabActive() {
    try {
      if (pageWindow.sessionStorage) {
        return pageWindow.sessionStorage.getItem(KEY_TAB_ACTIVE) === '1';
      }
    } catch {
      // 忽略 sessionStorage 访问限制
    }
    return tabActiveFallback;
  }

  function setTabActive(active) {
    tabActiveFallback = Boolean(active);
    try {
      if (pageWindow.sessionStorage) {
        if (active) {
          pageWindow.sessionStorage.setItem(KEY_TAB_ACTIVE, '1');
        } else {
          pageWindow.sessionStorage.removeItem(KEY_TAB_ACTIVE);
        }
      }
    } catch {
      // 忽略 sessionStorage 访问限制
    }
  }

  let panelCtrl = null;
  let updater = null;
  let navigatorCtrl = null;

  function addLog(message) {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const entry = `${hh}:${mm}:${ss} ${message}`;
    appendLog(entry);
    if (panelCtrl) panelCtrl.renderLogs();
  }

  function updateStatus(text) {
    if (panelCtrl) {
      panelCtrl.updateStatus(text);
    } else {
      state.statusText = text;
    }
  }

  function syncUi() {
    if (panelCtrl) panelCtrl.syncUi();
  }

  const gateBridge = createTopGateBridge({ pageWindow, state, addLog });

  function isRunActive(epoch) {
    return isTabActive() && state.running && epoch === runEpoch;
  }

  function clearRetryTimer() {
    if (retryTimerId !== null) {
      clearTimeout(retryTimerId);
      retryTimerId = null;
    }
    retryDeadline = 0;
  }

  function bumpRunEpoch() {
    runEpoch += 1;
    clearRetryTimer();
    for (const cancel of activeWaitCancels) {
      cancel();
    }
    activeWaitCancels.clear();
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
    saveState();
    lockManager.release();
    navigationInFlight = true;
    setTimeout(() => {
      navigationInFlight = false;
    }, CONFIG.pageReadyTimeoutMs);
    loc.href = url;
  }

  function handleLockLost() {
    bumpRunEpoch();
    lockManager.release();
    standbyByLock = true;
    busy = false;
    updateStatus('待命中：其他标签页已接管自动浏览');
    addLog('检测到主控锁被其他标签页接管，主动切为待命');
    syncUi();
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
    gateBridge.stopAutoClick();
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
        const target = state.listUrl || pickListUrl(state);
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
    gateBridge.startAutoClick();

    scheduleRetry(CONFIG.gatePollIntervalMs, () => {
      const gate = detectGateState();
      if (!gate && hasMainOutletContent()) {
        state.waitingGateReason = '';
        saveState();
        gateBridge.stopAutoClick();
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

    if (gate.type !== 'hard' && !hasMainOutletContent()) {
      await waitFor(() => hasMainOutletContent() || !detectGateState(), CONFIG.gateConfirmMs, {
        isActive: () => isRunActive(epoch),
        activeWaitCancels,
      });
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

  function handleRecoverableFailure(reason, epoch, shouldReloadOnRetry = false, failedTopicId = '') {
    if (!isRunActive(epoch)) return;
    void (async () => {
      if (await abortIfGateDetected(epoch)) return;

      const targetFailedId = failedTopicId || state.pendingTopicId || '';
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
          const target = state.listUrl || pickListUrl(state);
          if (target) {
            triggerHardNavigation(target);
            return;
          }
        }
        void run();
      }, epoch);
    })();
  }

  function stop(reason = '') {
    bumpRunEpoch();
    setTabActive(false);
    pausedByHidden = false;
    gateBridge.stopAutoClick();
    lockManager.release();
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

  async function start() {
    bumpRunEpoch();
    setTabActive(true);
    pausedByHidden = false;
    gateBridge.stopAutoClick();
    navigationInFlight = false;

    const acquired = await lockManager.tryAcquire();
    if (!isTabActive()) {
      if (acquired) lockManager.release();
      return;
    }

    // 抢锁后再重载存储：若锁被占用，绝不能在待命前清零主控标签页的冷却或计数状态
    reloadFromStorage();
    if (!acquired) {
      standbyByLock = true;
      updateStatus('待命中：其他标签页正在执行自动浏览');
      addLog('已有其他标签页在运行，本页进入待命');
      syncUi();
      return;
    }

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
    state.listUrl = pickListUrl(state, loc.origin || undefined);
    state.statusText = `运行中，准备开始 | 已浏览 ${state.totalViewed} 篇`;
    addLog('开始自动浏览');
    saveState();
    syncUi();
    void run();
  }

  function resetCache() {
    lastSpaListUrl = '';
    resetAll();
    syncUi();
  }

  function setListMode(mode) {
    const validModes = ['auto', ...CONFIG.listPaths];
    if (!validModes.includes(mode) || mode === state.listMode) return;
    state.listMode = mode;
    state.listPathIndex = 0;
    state.listSweepTriedCount = 0;
    state.listUrl = pickListUrl(state);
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
    if (nextValue === state.reviewWaitMs) {
      // 无效或超界输入即使未改变状态，也要把 UI 输入框回弹到合法值
      syncUi();
      return;
    }
    state.reviewWaitMs = nextValue;
    updateStatus(`停留时间已设置为 ${formatWaitMs(nextValue)}`);
    saveState();
    syncUi();
  }

  function toggleTheme() {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveState();
    if (panelCtrl) panelCtrl.applyTheme();
    syncUi();
  }

  async function run() {
    if (busy || !state.running || !isTabActive()) return;
    if (doc && doc.visibilityState === 'hidden') {
      pausedByHidden = true;
      updateStatus('页面在后台，切回前台后自动继续');
      syncUi();
      return;
    }
    pausedByHidden = false;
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

    const acquired = await lockManager.tryAcquire();
    if (!state.running) {
      if (acquired) lockManager.release();
      return;
    }
    if (!acquired) {
      standbyByLock = true;
      updateStatus('待命中：其他标签页正在执行自动浏览');
      syncUi();
      return;
    }

    // 获取主控锁后重载存储，确保接管其他标签页后不会用旧内存覆盖最新进度
    reloadFromStorage();
    if (!state.running || !isTabActive()) {
      lockManager.release();
      return;
    }
    standbyByLock = false;
    clearRetryTimer();
    busy = true;
    const epoch = runEpoch;

    try {
      while (isRunActive(epoch)) {
        if (!lockManager.renewIfOwned()) {
          handleLockLost();
          return;
        }
        if (await abortIfGateDetected(epoch)) return;

        if (isTopicPage()) {
          const completed = await navigatorCtrl.inspectCurrentTopic(epoch);
          if (!completed || !isRunActive(epoch)) return;

          if (state.topicsSinceRest >= CONFIG.restEveryTopics) {
            const restMs = randomInt(CONFIG.restMinMs, CONFIG.restMaxMs);
            state.topicsSinceRest = 0;
            saveState();
            const restSec = Math.round(restMs / 1000);
            updateStatus(`连续浏览 ${CONFIG.restEveryTopics} 篇，防风控休息 ${restSec} 秒`);
            addLog(`防风控间歇休息 ${restSec} 秒`);
            if (!(await wait(restMs, () => isRunActive(epoch), activeWaitCancels))) return;
          }

          const returnedInSpa = await navigatorCtrl.goToList(epoch);
          if (!returnedInSpa || !isRunActive(epoch)) return;
          continue;
        }

        if (!isListPage(state)) {
          updateStatus('当前不在列表页，准备跳转');
          const movedInSpa = await navigatorCtrl.goToList(epoch);
          if (!movedInSpa || !isRunActive(epoch)) return;
          continue;
        }

        const navigatedInSpa = await navigatorCtrl.openNextTopic(epoch);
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

  function handlePossibleRouteChange() {
    if (loc.href === lastObservedHref) return;
    const prevTopicId = lastObservedHref;
    lastObservedHref = loc.href;

    const prevMatch = prevTopicId.match(/\/t\/[^/]+\/(\d+)(?:\/|$)/);
    const nextMatch = (loc.href || '').match(/\/t\/[^/]+\/(\d+)(?:\/|$)/);
    if (navigationInFlight && prevMatch && nextMatch && prevMatch[1] === nextMatch[1]) {
      return;
    }

    navigationInFlight = false;
    if (!isTabActive() || !state.running) return;
    if (state.waitingGateReason && !detectGateState(doc, loc) && hasMainOutletContent(doc)) {
      state.waitingGateReason = '';
      saveState();
      gateBridge.stopAutoClick();
      addLog('页面已恢复正常，自动继续浏览');
      scheduleResume(400);
      return;
    }
    if (!busy && retryTimerId === null && !state.waitingGateReason && (!doc || doc.visibilityState !== 'hidden')) {
      scheduleResume(350);
    }
  }

  function wakeUpIfNeeded(reason) {
    if (!isTabActive() || !state.running || busy || navigationInFlight) return;
    if (pausedByHidden && (!doc || doc.visibilityState === 'visible')) {
      pausedByHidden = false;
      addLog('切回前台，恢复自动浏览');
      scheduleResume(250);
      return;
    }
    if (state.waitingGateReason) {
      if (!detectGateState(doc, loc) && hasMainOutletContent(doc)) {
        state.waitingGateReason = '';
        saveState();
        gateBridge.stopAutoClick();
        addLog('验证已完成，自动恢复浏览');
        scheduleResume(300);
      }
      return;
    }
    if (retryTimerId !== null && Date.now() < retryDeadline) return;
    addLog(reason);
    scheduleResume(250);
  }

  function installRouteAndLifecycleWatchers() {
    if (watchersInstalled) return;
    watchersInstalled = true;

    if (pageWindow.history && !hookedHistories.has(pageWindow.history)) {
      hookedHistories.add(pageWindow.history);
      const wrapHistory = (methodName) => {
        const original = pageWindow.history && pageWindow.history[methodName];
        if (typeof original !== 'function') return;
        pageWindow.history[methodName] = function (...args) {
          const result = original.apply(this, args);
          if (doc && typeof doc.dispatchEvent === 'function' && typeof Event === 'function') {
            doc.dispatchEvent(new Event('ld-auto-reader-route'));
          }
          return result;
        };
      };
      wrapHistory('pushState');
      wrapHistory('replaceState');
      if (typeof pageWindow.addEventListener === 'function') {
        pageWindow.addEventListener('popstate', () => {
          if (doc && typeof doc.dispatchEvent === 'function' && typeof Event === 'function') {
            doc.dispatchEvent(new Event('ld-auto-reader-route'));
          }
        });
      }
    }

    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('ld-auto-reader-route', handlePossibleRouteChange);
      doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState === 'visible') {
          wakeUpIfNeeded('切回前台，恢复检查');
        }
      });
    }
    const onPageShow = () => {
      // bfcache 恢复时 URL 未必变化，必须复位 navigationInFlight 防止永久锁死
      navigationInFlight = false;
      wakeUpIfNeeded('页面重新激活，恢复检查');
    };
    win.addEventListener('pageshow', onPageShow);
    win.addEventListener('online', () => wakeUpIfNeeded('网络恢复，恢复检查'));
    win.addEventListener('storage', (event) => {
      if (event.key === KEY_STATE) {
        const latest = loadJson(storage, KEY_STATE, null);
        if (latest && latest.running === false && isTabActive()) {
          bumpRunEpoch();
          setTabActive(false);
          pausedByHidden = false;
          lockManager.release();
          standbyByLock = false;
          navigationInFlight = false;
          reloadFromStorage();
          syncUi();
          return;
        }
      }
      if (event.key === KEY_LOCK && isTabActive() && state.running && standbyByLock && !busy) {
        void lockManager.tryAcquire().then((acquired) => {
          if (acquired && isTabActive() && state.running && standbyByLock && !busy) {
            reloadFromStorage();
            standbyByLock = false;
            addLog('主控标签页已释放，接管自动浏览');
            syncUi();
            scheduleResume(400);
          }
        });
      }
    });

    const onUnload = () => {
      navigationInFlight = true;
      saveState();
      lockManager.release();
    };
    win.addEventListener('beforeunload', onUnload);
    win.addEventListener('pagehide', onUnload);
    if (pageWindow && pageWindow !== win && typeof pageWindow.addEventListener === 'function') {
      pageWindow.addEventListener('pageshow', onPageShow);
      pageWindow.addEventListener('beforeunload', onUnload);
      pageWindow.addEventListener('pagehide', onUnload);
    }

    if (watchdogTimerId === null) {
      watchdogTimerId = setInterval(() => {
        handlePossibleRouteChange();
        if (!isTabActive() || !state.running) return;
        if (doc && doc.visibilityState === 'hidden') return;

        if (state.waitingGateReason) {
          const gate = detectGateState(doc, loc);
          if (!gate && hasMainOutletContent(doc)) {
            state.waitingGateReason = '';
            saveState();
            gateBridge.stopAutoClick();
            addLog('人机验证已通过，自动恢复浏览');
            scheduleResume(500);
          }
          return;
        }

        if (standbyByLock) {
          void lockManager.tryAcquire().then((acquired) => {
            if (acquired && isTabActive() && state.running && standbyByLock && !busy) {
              reloadFromStorage();
              standbyByLock = false;
              addLog('接管自动化主控权，继续浏览');
              syncUi();
              scheduleResume(400);
            }
          });
          return;
        }

        if (busy) {
          if (!navigationInFlight && !lockManager.renewIfOwned()) {
            handleLockLost();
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

  function init() {
    gateBridge.installListener();

    const mountAfterReady = () => {
      updater = createUpdater({ state, saveState, addLog, syncUi });
      panelCtrl = deps.panelCtrl || createPanelController({
        store,
        updater,
        getCurrentVersion,
        onStart: () => { void start(); },
        onStop: () => stop(),
        onReset: resetCache,
        onSetListMode: setListMode,
        onSetDeepRead: setDeepRead,
        onSetReviewWaitMs: setReviewWaitMs,
        onToggleTheme: toggleTheme,
        getStandbyByLock: () => standbyByLock,
        getIsTabActive: isTabActive,
        doc,
        win,
      });
      navigatorCtrl = deps.navigatorCtrl || createDiscourseNavigator({
        pageWindow,
        store,
        lockManager,
        isRunActive,
        activeWaitCancels,
        abortIfGateDetected,
        handleRecoverableFailure,
        scheduleRetry,
        stop,
        triggerHardNavigation,
        updateStatus,
        addLog,
        syncUi,
        getLastSpaListUrl: () => lastSpaListUrl,
        setLastSpaListUrl: (url) => { lastSpaListUrl = url; },
        onLockLost: handleLockLost,
        onHiddenPause: (topicId) => {
          pausedByHidden = true;
          updateStatus(`帖子 ${topicId} 在后台，切回前台后继续阅读`);
          addLog('标签页处于后台，暂停计数等待切回前台');
          syncUi();
        },
      });

      if (!panelCtrl.mount()) return;
      installRouteAndLifecycleWatchers();

      if (state.running && isTabActive()) {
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

      updater.scheduleAutoUpdateCheck();
    };

    if (doc && doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', mountAfterReady, { once: true });
      return;
    }
    mountAfterReady();
  }

  function destroy() {
    bumpRunEpoch();
    if (watchdogTimerId !== null) {
      clearInterval(watchdogTimerId);
      watchdogTimerId = null;
    }
    if (panelCtrl && typeof panelCtrl.unmount === 'function') {
      panelCtrl.unmount();
    }
    lockManager.release();
  }

  return {
    init,
    destroy,
    start,
    stop,
    setReviewWaitMs,
    getState: () => state,
    getFlags: () => ({
      busy,
      standbyByLock,
      navigationInFlight,
      pausedByHidden,
      tabActive: isTabActive(),
    }),
  };
}

export function startLinuxDoRunner(pageWindow) {
  const controller = createRunnerController(pageWindow);
  controller.init();
  return controller;
}
