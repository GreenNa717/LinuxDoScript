export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function randomInt(min, max) {
  const low = Math.ceil(min);
  const high = Math.floor(max);
  if (high <= low) return low;
  return Math.floor(Math.random() * (high - low + 1)) + low;
}

export function formatWaitMs(ms) {
  return `${Math.round(ms / 1000)} 秒`;
}

export function getOriginHostname(origin) {
  try {
    return new URL(origin).hostname;
  } catch {
    return '';
  }
}

export function isVisible(el, win = typeof window !== 'undefined' ? window : null) {
  if (!el || typeof el.getBoundingClientRect !== 'function') return false;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (win && typeof win.getComputedStyle === 'function') {
    const style = win.getComputedStyle(el);
    if (style && (style.visibility === 'hidden' || style.display === 'none')) {
      return false;
    }
  }
  return true;
}

export function wait(ms, isActive = () => true, activeWaitCancels = null) {
  if (!isActive()) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    let timerId = null;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (timerId !== null) clearTimeout(timerId);
      if (activeWaitCancels) activeWaitCancels.delete(onCancel);
      resolve(ok);
    };
    const onCancel = () => finish(false);

    if (activeWaitCancels) activeWaitCancels.add(onCancel);
    timerId = setTimeout(() => finish(Boolean(isActive())), ms);
  });
}

export function waitFor(predicate, timeoutMs, options = {}) {
  const {
    isActive = () => true,
    activeWaitCancels = null,
    doc = typeof document !== 'undefined' ? document : null,
    win = typeof window !== 'undefined' ? window : null,
    observeRoot = null,
    pollIntervalMs = 500,
  } = options;

  try {
    if (predicate()) return Promise.resolve(true);
  } catch {
    // 忽略瞬时 DOM 检查异常
  }
  if (!isActive()) return Promise.resolve(false);

  return new Promise((resolve) => {
    let settled = false;
    let observer = null;
    let pollId = null;
    let timeoutId = null;
    let rafId = null;
    let throttleTimerId = null;

    const cancelScheduledCheck = () => {
      if (rafId !== null && win && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(rafId);
      }
      rafId = null;
      if (throttleTimerId !== null) {
        clearTimeout(throttleTimerId);
        throttleTimerId = null;
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cancelScheduledCheck();
      if (observer) observer.disconnect();
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('ld-auto-reader-route', check);
      }
      if (pollId !== null) clearInterval(pollId);
      if (timeoutId !== null) clearTimeout(timeoutId);
      if (activeWaitCancels) activeWaitCancels.delete(onCancel);
      resolve(result);
    };
    const onCancel = () => finish(false);

    const check = () => {
      if (settled) return false;
      if (!isActive()) {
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

    // 使用 rAF / 短定时器合并同帧内的密集 DOM 变更，避免每次微变更都同步触发重排
    const scheduleCheck = () => {
      if (settled || rafId !== null || throttleTimerId !== null) return;
      const isHidden = doc && doc.visibilityState === 'hidden';
      if (!isHidden && win && typeof win.requestAnimationFrame === 'function') {
        rafId = win.requestAnimationFrame(() => {
          rafId = null;
          check();
        });
      } else {
        throttleTimerId = setTimeout(() => {
          throttleTimerId = null;
          check();
        }, 50);
      }
    };

    if (activeWaitCancels) activeWaitCancels.add(onCancel);
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('ld-auto-reader-route', check);
    }

    const ObserverCtor = (win && win.MutationObserver) || (typeof MutationObserver === 'function' ? MutationObserver : null);
    const targetNode = observeRoot || (doc && (doc.querySelector?.('#main-outlet') || doc.body || doc.documentElement));
    if (ObserverCtor && targetNode) {
      try {
        observer = new ObserverCtor(scheduleCheck);
        observer.observe(targetNode, { childList: true, subtree: true });
      } catch {
        observer = null;
      }
    }

    pollId = setInterval(check, pollIntervalMs);
    timeoutId = setTimeout(() => {
      if (!check()) finish(false);
    }, timeoutMs);
  });
}
