import {
  CHALLENGE_SELECTORS,
  CHALLENGE_TITLE_RE,
  CONFIG,
  NON_LIST_CONTAINER_SELECTOR,
  SHOW_MORE_SELECTORS,
  TOPIC_ERROR_SELECTOR,
  TOPIC_ERROR_TEXT_RE,
  TOPIC_LINK_SELECTORS,
  TOPIC_POST_SELECTOR,
} from './meta.js';
import { clamp, formatWaitMs, isVisible, randomInt, wait, waitFor } from './utils.js';

export function getTopicId(url, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  try {
    const parsed = new URL(url, origin);
    if (parsed.origin !== origin) return '';
    const match = parsed.pathname.match(/^\/t\/[^/]+\/(\d+)(?:\/|$)/);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

export function isValidListUrl(url, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  try {
    const parsed = new URL(url, origin);
    if (parsed.origin !== origin) return false;
    return CONFIG.listPaths.some((path) => parsed.pathname === path || parsed.pathname.startsWith(`${path}/`));
  } catch {
    return false;
  }
}

export function getActiveListPath(state) {
  if (state.listMode === 'auto') {
    return CONFIG.autoListPaths[state.listPathIndex] || CONFIG.autoListPaths[0];
  }
  return state.listMode;
}

export function pickListUrl(state, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  const path = getActiveListPath(state) || '/unseen';
  return new URL(path, origin).href;
}

export function isListPage(state, pathname = typeof location !== 'undefined' ? location.pathname : '/') {
  const allowedPaths = state.listMode === 'auto' ? CONFIG.autoListPaths : [state.listMode];
  return allowedPaths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export function isTopicPage(href = typeof location !== 'undefined' ? location.href : '', origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  return Boolean(getTopicId(href, origin));
}

export function isSafeShowMoreControl(el, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  if (!el || !isVisible(el, win)) return false;
  if (el.closest && el.closest(NON_LIST_CONTAINER_SELECTOR)) return false;
  if (el.tagName === 'A') {
    const rawHref = (el.getAttribute('href') || '').trim();
    if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) {
      return true;
    }
    try {
      const parsed = new URL(rawHref, origin);
      return parsed.origin === origin && isValidListUrl(parsed.href, origin) && !getTopicId(parsed.href, origin);
    } catch {
      return false;
    }
  }
  return true;
}

export function findShowMoreControl(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  if (!doc) return null;
  for (const selector of SHOW_MORE_SELECTORS) {
    for (const el of doc.querySelectorAll(selector)) {
      if (isSafeShowMoreControl(el, win, origin)) return el;
    }
  }
  return null;
}

export function hasMainOutletContent(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return false;
  return Boolean(doc.querySelector('#main-outlet, .topic-list, .topic-post, #post_1'));
}

export function detectGateState(doc = typeof document !== 'undefined' ? document : null, loc = typeof location !== 'undefined' ? location : null) {
  if (!doc || !loc) return null;
  const hasMainContent = hasMainOutletContent(doc);

  if (!hasMainContent) {
    if (CHALLENGE_TITLE_RE.test(doc.title || '')) {
      return { type: 'challenge', reason: '检测到 Cloudflare 人机验证，通过后将自动继续' };
    }
    for (const selector of CHALLENGE_SELECTORS) {
      if (doc.querySelector(selector)) {
        return { type: 'challenge', reason: '检测到 Cloudflare 人机验证，通过后将自动继续' };
      }
    }
    for (const frame of doc.querySelectorAll('iframe[src*="challenges.cloudflare.com"]')) {
      const rect = frame.getBoundingClientRect();
      if (rect.width > 50 && rect.height > 30) {
        return { type: 'challenge', reason: '检测到可见的人机验证框，通过后将自动继续' };
      }
    }
  }

  if (loc.pathname === '/login') {
    return { type: 'hard', reason: '检测到跳转至登录页，请重新登录后再点击开始' };
  }

  const body = doc.body;
  if (
    body
    && body.classList
    && body.classList.contains('anon')
    && !doc.querySelector('.current-user')
    && hasMainContent
  ) {
    return { type: 'hard', reason: '检测到当前未登录 Linux.do，请先登录后再点击开始' };
  }

  if (!hasMainContent && body && /too many requests|rate limit|error 429/i.test(body.textContent || '')) {
    return { type: 'ratelimit', reason: '检测到请求频率受限（429）' };
  }

  return null;
}

export function findTopicRetryButton(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null) {
  if (!doc) return null;
  const scoped = doc.querySelector(
    '.topic-error button, .topic-error .btn-primary, #main-outlet .topic-error .btn',
  );
  if (scoped && isVisible(scoped, win)) return scoped;
  for (const btn of doc.querySelectorAll('#main-outlet button, #main-outlet .btn')) {
    if (isVisible(btn, win) && /^(重试|retry)$/i.test((btn.textContent || '').trim())) {
      return btn;
    }
  }
  return null;
}

export function detectTopicError(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc) return false;
  if (doc.querySelector(TOPIC_POST_SELECTOR)) return false;
  if (doc.querySelector(TOPIC_ERROR_SELECTOR)) return true;
  const outlet = doc.querySelector('#main-outlet');
  if (outlet && TOPIC_ERROR_TEXT_RE.test(outlet.textContent || '')) return true;
  return false;
}

export function queryTopicLinks(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
  if (!doc) return [];
  const unique = new Map();
  for (const selector of TOPIC_LINK_SELECTORS) {
    for (const link of doc.querySelectorAll(selector)) {
      if (!isVisible(link, win)) continue;
      if (link.closest && link.closest(NON_LIST_CONTAINER_SELECTOR)) continue;
      const id = getTopicId(link.href, origin);
      if (!id || unique.has(id)) continue;
      unique.set(id, link);
    }
    if (unique.size > 0) break;
  }
  return [...unique.values()];
}

export function collectTopicLinks({ store, doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do' }) {
  const candidates = queryTopicLinks(doc, win, origin).filter((link) => {
    const id = getTopicId(link.href, origin);
    return id && !store.visited.has(id) && !store.isTopicSkipped(id);
  });
  const unreadPreferred = candidates.filter((link) => {
    const row = link.closest ? link.closest('tr.topic-list-item, .topic-list-item') : null;
    return !row || !row.classList || !row.classList.contains('visited');
  });
  return unreadPreferred.length > 0 ? unreadPreferred : candidates;
}

export function findListNavLink(targetPath, doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null) {
  if (!doc) return null;
  const candidates = doc.querySelectorAll(`a[href="${targetPath}"], a[href^="${targetPath}?"]`);
  for (const link of candidates) {
    if (isVisible(link, win)) return link;
  }
  return null;
}

export function computeJitteredWaitMs(baseWaitMs) {
  const min = Math.max(CONFIG.minReviewWaitMs, Math.round(baseWaitMs * CONFIG.waitJitterMinRatio));
  const max = Math.min(CONFIG.maxReviewWaitMs, Math.round(baseWaitMs * CONFIG.waitJitterMaxRatio));
  if (max <= min) return baseWaitMs;
  return randomInt(min, max);
}

export function createDiscourseNavigator({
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
  getLastSpaListUrl,
  setLastSpaListUrl,
  onLockLost,
}) {
  const { state, saveState, rememberVisited, rememberSkipped, failedTopicAttempts } = store;

  function waitEpoch(ms, epoch) {
    return wait(ms, () => isRunActive(epoch), activeWaitCancels);
  }

  function waitForEpoch(predicate, timeoutMs, epoch) {
    return waitFor(predicate, timeoutMs, {
      isActive: () => isRunActive(epoch),
      activeWaitCancels,
    });
  }

  function getEffectiveSpaTimeoutMs() {
    return document.visibilityState === 'hidden'
      ? Math.max(CONFIG.spaNavigateTimeoutMs, CONFIG.hiddenSpaNavigateTimeoutMs)
      : CONFIG.spaNavigateTimeoutMs;
  }

  async function navigateToListInSpa(targetUrl, epoch) {
    let targetPath = getActiveListPath(state);
    try {
      targetPath = new URL(targetUrl, location.origin).pathname;
    } catch {
      targetPath = getActiveListPath(state);
    }
    if (!CONFIG.listPaths.some((p) => targetPath === p || targetPath.startsWith(`${p}/`))) {
      targetPath = getActiveListPath(state);
    }

    const timeoutMs = getEffectiveSpaTimeoutMs();
    const isAtTargetList = () => (
      !isTopicPage()
      && (location.pathname === targetPath || location.pathname.startsWith(`${targetPath}/`))
    );
    const waitArrival = (ms = timeoutMs) => waitForEpoch(() => isAtTargetList() && hasMainOutletContent(), ms, epoch);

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

    const lastSpaListUrl = getLastSpaListUrl();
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

  async function goToList(epoch) {
    const target = isValidListUrl(state.listUrl) ? state.listUrl : pickListUrl(state);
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
    if (switchedInSpa) return true;

    triggerHardNavigation(target);
    return false;
  }

  async function tryLoadMoreTopics(epoch) {
    if (!isListPage(state) || isTopicPage()) return [];

    const showMoreBtn = findShowMoreControl();
    if (showMoreBtn) {
      addLog('尝试加载顶部新话题提示');
      showMoreBtn.click();
      await waitForEpoch(() => collectTopicLinks({ store }).length > 0 || !isListPage(state) || isTopicPage(), 5000, epoch);
      if (!isRunActive(epoch) || !isListPage(state) || isTopicPage()) return [];
      const afterBanner = collectTopicLinks({ store });
      if (afterBanner.length > 0) return afterBanner;
    }

    if (!isListPage(state) || isTopicPage()) return [];
    const beforeCount = queryTopicLinks().length;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
    addLog('列表底部滚动加载更多');
    await waitForEpoch(
      () => collectTopicLinks({ store }).length > 0 || queryTopicLinks().length > beforeCount || !isListPage(state) || isTopicPage(),
      6000,
      epoch,
    );
    if (!isRunActive(epoch) || !isListPage(state) || isTopicPage()) return [];
    return collectTopicLinks({ store });
  }

  async function tryRotateNextList(epoch) {
    if (state.listMode !== 'auto') return false;
    const paths = CONFIG.autoListPaths;
    if (paths.length <= 1) return false;

    state.listSweepTriedCount += 1;
    if (state.listSweepTriedCount >= paths.length) {
      state.listSweepTriedCount = 0;
      state.listPathIndex = 0;
      state.listUrl = pickListUrl(state);
      saveState();
      return false;
    }

    state.listPathIndex = (state.listPathIndex + 1) % paths.length;
    const nextPath = getActiveListPath(state);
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

  function scheduleListRefreshWait(epoch) {
    if (!isRunActive(epoch)) return;
    const delayMs = randomInt(CONFIG.emptyListRetryMinMs, CONFIG.emptyListRetryMaxMs);
    const waitSec = Math.round(delayMs / 1000);
    const msg = `所有列表暂无未读新帖，${waitSec} 秒后刷新重扫`;
    updateStatus(msg);
    addLog(msg);
    scheduleRetry(delayMs, () => {
      state.listPathIndex = 0;
      const target = pickListUrl(state);
      state.listUrl = target;
      saveState();
      if (target) {
        triggerHardNavigation(target);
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

    return waitForEpoch(
      () => getTopicId(location.href) === topicId || (location.href !== previousHref && isTopicPage()),
      getEffectiveSpaTimeoutMs(),
      epoch,
    );
  }

  async function openNextTopic(epoch) {
    updateStatus(`等待列表 (${getActiveListPath(state)}) 加载...`);
    const ready = await waitForEpoch(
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

    let links = collectTopicLinks({ store });
    if (links.length === 0) {
      links = await tryLoadMoreTopics(epoch);
      if (!isRunActive(epoch)) return false;
      if (await abortIfGateDetected(epoch)) return false;
      if (!isListPage(state) || isTopicPage()) return false;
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
    if (!(await waitEpoch(thinkDelayMs, epoch))) return false;
    if (await abortIfGateDetected(epoch)) return false;

    if (!isListPage(state) || isTopicPage()) {
      return false;
    }

    state.pendingTopicId = topicId;
    state.listUrl = isValidListUrl(location.href) ? location.href : pickListUrl(state);
    setLastSpaListUrl(state.listUrl);
    saveState();
    syncUi();

    const switchedInSpa = await navigateToTopic(nextLink, topicId, epoch);
    if (!isRunActive(epoch)) return false;

    if (switchedInSpa) return true;

    if (getTopicId(location.href) !== topicId) {
      addLog(`帖子 ${topicId} 回退整页跳转`);
      triggerHardNavigation(nextLink.href);
    }
    return false;
  }

  async function deepReadTopic(topicId, epoch) {
    const startedAt = Date.now();
    let stagnantCount = 0;
    let pass = 0;

    window.scrollTo({ top: 0, behavior: 'auto' });
    if (!(await waitEpoch(randomInt(300, 550), epoch))) return false;

    while (isRunActive(epoch) && pass < CONFIG.deepReadMaxPasses) {
      if (Date.now() - startedAt >= CONFIG.deepReadMaxDurationMs) {
        addLog(`帖子 ${topicId} 深读达单帖时长上限，结束本帖`);
        break;
      }
      if (await abortIfGateDetected(epoch)) return false;

      pass += 1;
      if (pass % 5 === 0 && !lockManager.renewIfOwned()) {
        onLockLost();
        return false;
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
      if (!(await waitEpoch(pauseMs, epoch))) return false;

      const updatedHeight = document.documentElement.scrollHeight;
      if (atBottom) {
        if (updatedHeight - totalHeight >= 40) {
          stagnantCount = 0;
        } else {
          stagnantCount += 1;
          if (stagnantCount >= 2) break;
        }
      } else {
        stagnantCount = 0;
      }
    }

    return isRunActive(epoch);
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
        const target = isValidListUrl(state.listUrl) ? state.listUrl : pickListUrl(state);
        triggerHardNavigation(target);
        return false;
      }
      saveState();
    } else if (state.sameTopicRepeatCount !== 0) {
      state.sameTopicRepeatCount = 0;
      saveState();
    }

    updateStatus(`等待帖子 ${topicId} 正文加载`);
    let postReady = await waitForEpoch(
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
        if (!(await waitEpoch(cooldownMs, epoch))) return false;
        if (await abortIfGateDetected(epoch)) return false;

        try {
          retryBtn.click();
        } catch {
          // 点击失败则直接走后续回退跳过逻辑
        }

        if (!(await waitEpoch(800, epoch))) return false;
        postReady = await waitForEpoch(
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
      // 后台标签页受浏览器定时器节流限制，简化等待避免卡死单篇
      window.scrollTo({ top: Math.round(scrollableHeight * 0.55), behavior: 'auto' });
      const actualWaitMs = computeJitteredWaitMs(state.reviewWaitMs);
      updateStatus(`后台浏览帖子 ${topicId}，停留 ${formatWaitMs(actualWaitMs)}`);
      if (!(await waitEpoch(actualWaitMs, epoch))) return false;
      window.scrollTo({ top: scrollableHeight, behavior: 'auto' });
    } else if (state.deepRead) {
      const deepReadOk = await deepReadTopic(topicId, epoch);
      if (!deepReadOk || !isRunActive(epoch)) return false;
      const settleMs = Math.min(computeJitteredWaitMs(state.reviewWaitMs), 2500);
      updateStatus(`深读完成 ${topicId}，准备返回列表`);
      if (!(await waitEpoch(settleMs, epoch))) return false;
    } else {
      window.scrollTo({ top: 0, behavior: 'auto' });
      if (!(await waitEpoch(randomInt(250, 500), epoch))) return false;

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
          if (!(await waitEpoch(scrollPause, epoch))) return false;
        }
      }

      const actualWaitMs = computeJitteredWaitMs(state.reviewWaitMs);
      updateStatus(`帖子 ${topicId} 停留 ${formatWaitMs(actualWaitMs)}`);
      if (!(await waitEpoch(actualWaitMs, epoch))) return false;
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

  return {
    goToList,
    navigateToListInSpa,
    navigateToTopic,
    openNextTopic,
    tryLoadMoreTopics,
    tryRotateNextList,
    inspectCurrentTopic,
    deepReadTopic,
  };
}
