import { loadJson, saveJson } from './storage.js';

export function createLockManager({
  storage,
  tabId,
  lockKey,
  resourceName,
  ttlMs,
  nav = typeof navigator !== 'undefined' ? navigator : null,
}) {
  let webLockOwned = false;
  let webLockRelease = null;
  let webLockEpoch = 0;

  function readStorageLock() {
    const lock = loadJson(storage, lockKey, null);
    if (!lock || typeof lock !== 'object' || typeof lock.tabId !== 'string' || typeof lock.expiresAt !== 'number') {
      return null;
    }
    return lock;
  }

  function writeStorageLock() {
    saveJson(storage, lockKey, { tabId, expiresAt: Date.now() + ttlMs });
  }

  function releaseStorageLockIfOwned() {
    const lock = readStorageLock();
    if (lock && lock.tabId === tabId) {
      storage.removeItem(lockKey);
    }
  }

  function releaseWebLock() {
    webLockEpoch += 1;
    webLockOwned = false;
    if (typeof webLockRelease === 'function') {
      const releaseFn = webLockRelease;
      webLockRelease = null;
      try {
        releaseFn();
      } catch {
        // 忽略释放异常
      }
    }
  }

  async function tryAcquire() {
    if (nav && nav.locks && typeof nav.locks.request === 'function') {
      if (webLockOwned) {
        writeStorageLock();
        return true;
      }

      const epoch = ++webLockEpoch;
      try {
        const acquired = await new Promise((resolve) => {
          let settled = false;
          nav.locks
            .request(resourceName, { ifAvailable: true }, (lock) => {
              if (!lock) {
                if (!settled) {
                  settled = true;
                  resolve(false);
                }
                return;
              }
              if (epoch !== webLockEpoch) {
                if (!settled) {
                  settled = true;
                  resolve(false);
                }
                return;
              }
              webLockOwned = true;
              writeStorageLock();
              if (!settled) {
                settled = true;
                resolve(true);
              }
              return new Promise((releaseResolve) => {
                webLockRelease = releaseResolve;
              });
            })
            .catch(() => {
              if (!settled) {
                settled = true;
                resolve(false);
              }
            });
        });
        if (acquired) return true;
        return false;
      } catch {
        // Web Locks 不可用时降级到 storage 租约锁
      }
    }

    const now = Date.now();
    const lock = readStorageLock();
    if (lock && lock.tabId !== tabId && lock.expiresAt > now) {
      return false;
    }
    writeStorageLock();
    const confirmed = readStorageLock();
    return Boolean(confirmed && confirmed.tabId === tabId);
  }

  function renewIfOwned() {
    if (nav && nav.locks && typeof nav.locks.request === 'function') {
      // Web Locks 由浏览器底层维持活跃态，无需每 15 秒重写 localStorage 制造无谓的 storage 事件噪音
      return webLockOwned;
    }

    const now = Date.now();
    const lock = readStorageLock();
    if (lock && lock.tabId !== tabId && lock.expiresAt > now) {
      return false;
    }
    writeStorageLock();
    const confirmed = readStorageLock();
    return Boolean(confirmed && confirmed.tabId === tabId);
  }

  function release() {
    releaseWebLock();
    releaseStorageLockIfOwned();
  }

  function isOwned() {
    if (nav && nav.locks && typeof nav.locks.request === 'function') {
      return webLockOwned;
    }
    const lock = readStorageLock();
    return Boolean(lock && lock.tabId === tabId && lock.expiresAt > Date.now());
  }

  return {
    tryAcquire,
    renewIfOwned,
    release,
    isOwned,
  };
}
