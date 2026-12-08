import { CONFIG } from './meta.js';

export function getCurrentVersion() {
  if (typeof GM_info !== 'undefined' && GM_info?.script?.version) {
    return String(GM_info.script.version).trim();
  }
  return CONFIG.version;
}

export function parseUserscriptMeta(sourceText) {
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

export function compareVersions(a, b) {
  const splitVer = (raw) => {
    const cleaned = String(raw || '').trim().replace(/^v/i, '').split('+')[0];
    const dashIdx = cleaned.indexOf('-');
    const coreStr = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
    const preStr = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';
    const core = coreStr.split('.').map((part) => {
      const num = Number.parseInt(part, 10);
      return Number.isFinite(num) ? num : 0;
    });
    const pre = preStr ? preStr.split('.') : [];
    return { core, pre };
  };

  const verA = splitVer(a);
  const verB = splitVer(b);
  const coreLen = Math.max(verA.core.length, verB.core.length);
  for (let i = 0; i < coreLen; i += 1) {
    const numA = verA.core[i] || 0;
    const numB = verB.core[i] || 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }

  if (verA.pre.length === 0 && verB.pre.length === 0) return 0;
  if (verA.pre.length === 0) return 1;
  if (verB.pre.length === 0) return -1;

  const preLen = Math.max(verA.pre.length, verB.pre.length);
  for (let i = 0; i < preLen; i += 1) {
    const partA = verA.pre[i];
    const partB = verB.pre[i];
    if (partA === undefined) return -1;
    if (partB === undefined) return 1;
    const isNumA = /^\d+$/.test(partA);
    const isNumB = /^\d+$/.test(partB);
    if (isNumA && isNumB) {
      const nA = Number.parseInt(partA, 10);
      const nB = Number.parseInt(partB, 10);
      if (nA > nB) return 1;
      if (nA < nB) return -1;
    } else if (isNumA !== isNumB) {
      return isNumA ? -1 : 1;
    } else if (partA !== partB) {
      return partA > partB ? 1 : -1;
    }
  }
  return 0;
}

export function fetchRemoteText(url, timeoutMs, extraHeaders = {}, transport = {}) {
  const gmRequest = transport.gmRequest !== undefined
    ? transport.gmRequest
    : (typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null);
  const fetchFn = transport.fetchFn !== undefined
    ? transport.fetchFn
    : (typeof fetch === 'function' ? fetch : null);

  if (typeof gmRequest === 'function') {
    return new Promise((resolve, reject) => {
      gmRequest({
        method: 'GET',
        url,
        timeout: timeoutMs,
        headers: { 'Cache-Control': 'no-cache', ...extraHeaders },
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

  if (typeof fetchFn === 'function') {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timerId = controller && timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    return fetchFn(url, {
      cache: 'no-store',
      headers: extraHeaders,
      signal: controller ? controller.signal : undefined,
    })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.text();
      })
      .finally(() => {
        if (timerId !== null) clearTimeout(timerId);
      });
  }

  return Promise.reject(new Error('当前环境不支持网络请求'));
}

export async function fetchLatestRemoteMeta(transport = {}) {
  let lastError = null;
  const rangeHeader = { Range: `bytes=0-${CONFIG.updateHeadRangeBytes - 1}` };

  for (const baseUrl of CONFIG.updateCheckUrls) {
    const separator = baseUrl.includes('?') ? '&' : '?';
    const url = `${baseUrl}${separator}t=${Date.now()}`;
    try {
      // 优先请求头部 Range 字节以节省流量，未截取到完整 UserScript 块时回退全量拉取
      const headText = await fetchRemoteText(url, CONFIG.updateCheckTimeoutMs, rangeHeader, transport);
      const headMeta = parseUserscriptMeta(headText);
      if (headMeta && headMeta.version) return headMeta;

      const fullText = await fetchRemoteText(url, CONFIG.updateCheckTimeoutMs, {}, transport);
      const fullMeta = parseUserscriptMeta(fullText);
      if (fullMeta && fullMeta.version) return fullMeta;
      lastError = new Error('未识别到远程脚本版本号');
    } catch (error) {
      try {
        const fullText = await fetchRemoteText(url, CONFIG.updateCheckTimeoutMs, {}, transport);
        const fullMeta = parseUserscriptMeta(fullText);
        if (fullMeta && fullMeta.version) return fullMeta;
      } catch (fallbackError) {
        lastError = fallbackError;
        continue;
      }
      lastError = error;
    }
  }
  throw lastError || new Error('检查更新失败');
}

export function createUpdater({ state, saveState, addLog, syncUi }) {
  let checkingUpdate = false;
  let updateFeedback = null;
  let availableUpdate = null;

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

  function scheduleAutoUpdateCheck() {
    const elapsed = Date.now() - state.lastUpdateCheckAt;
    if (elapsed < CONFIG.updateCheckIntervalMs) return;
    setTimeout(() => {
      void checkForUpdates({ manual: false });
    }, 3500);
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

  return {
    checkForUpdates,
    scheduleAutoUpdateCheck,
    applyUpdate,
    dismissUpdate,
    getUiState: () => ({
      checkingUpdate,
      updateFeedback,
      availableUpdate,
    }),
  };
}
