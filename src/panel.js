import { CONFIG } from './meta.js';
import { isValidPanelPosition } from './storage.js';
import { clamp, formatWaitMs } from './utils.js';

export function createPanelController({
  store,
  updater,
  getCurrentVersion,
  onStart,
  onStop,
  onReset,
  onSetListMode,
  onSetDeepRead,
  onSetReviewWaitMs,
  onToggleTheme,
  getStandbyByLock,
  getIsTabActive,
}) {
  const { state, visited, saveState } = store;

  let host = null;
  let root = null;
  let toggleBtnEl = null;
  let statusEl = null;
  let logsEl = null;
  let totalEl = null;
  let visitedEl = null;
  let waitInputEl = null;
  let waitHintEl = null;
  let listModeEl = null;
  let deepReadToggleEl = null;
  let themeToggleEl = null;
  let collapseToggleEl = null;
  let checkUpdateBtnEl = null;
  let versionLabelEl = null;
  let updateBannerEl = null;
  let updateTextEl = null;
  let updateApplyBtnEl = null;
  let updateDismissBtnEl = null;
  let panelBodyEl = null;
  let dragCleanup = null;

  function buildStyles() {
    return `
      :host {
        all: initial;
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
        max-height: calc(100vh - ${CONFIG.panelViewportGapPx * 2}px);
        display: block;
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
      }
      :host([data-dragging="true"]) {
        cursor: grabbing;
      }
      :host([data-collapsed="true"]) {
        width: min(260px, calc(100vw - 24px));
      }
      :host([data-theme="light"]) {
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
      * {
        box-sizing: border-box;
      }
      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 14px 14px 10px;
        cursor: grab;
        touch-action: none;
        user-select: none;
      }
      .header-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .title {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .title strong {
        font-size: 14px;
        font-weight: 700;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .title span {
        color: var(--panel-muted);
        font-size: 11px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .theme-btn,
      .collapse-btn {
        font: inherit;
        border: 1px solid var(--panel-border);
        background: var(--panel-bg-soft);
        color: var(--panel-text);
        border-radius: 6px;
        padding: 6px 10px;
        cursor: pointer;
        white-space: nowrap;
        line-height: 1.2;
      }
      :host([data-collapsed="true"]) .header {
        padding: 10px 12px;
      }
      :host([data-collapsed="true"]) .title span {
        display: none;
      }
      .body {
        display: block;
        max-height: calc(100vh - 72px);
        overflow: auto;
        overscroll-behavior: contain;
      }
      :host([data-collapsed="true"]) .body {
        display: none;
      }
      .grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        padding: 0 14px 12px;
      }
      .metric {
        background: var(--panel-bg-soft);
        border: 1px solid var(--panel-border);
        border-radius: 6px;
        padding: 10px 12px;
        min-height: 78px;
      }
      .metric-label {
        font-size: 11px;
        color: var(--panel-muted);
      }
      .metric-value {
        margin-top: 8px;
        font-size: 24px;
        font-weight: 700;
        color: var(--panel-accent);
      }
      .section {
        padding: 0 14px 12px;
      }
      .section-card {
        background: var(--panel-bg-soft);
        border: 1px solid var(--panel-border);
        border-radius: 6px;
        padding: 12px;
      }
      .section-title {
        font-size: 11px;
        color: var(--panel-muted);
        margin-bottom: 8px;
      }
      .status {
        min-height: 34px;
        word-break: break-word;
      }
      .log-list {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid var(--panel-border);
        font-size: 11px;
        line-height: 1.45;
        color: var(--panel-muted);
        white-space: pre-line;
        word-break: break-word;
      }
      .field-row {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 10px;
        align-items: center;
      }
      .field-row + .field-row {
        margin-top: 8px;
      }
      label {
        font-size: 12px;
        color: var(--panel-text);
      }
      input[type="number"],
      select {
        border: 1px solid var(--panel-border);
        border-radius: 6px;
        background: var(--panel-input-bg);
        color: var(--panel-text);
        padding: 8px 10px;
        outline: none;
        font: inherit;
      }
      input[type="number"] {
        width: 84px;
      }
      select {
        max-width: 162px;
        font-size: 12px;
      }
      input[type="checkbox"] {
        width: 16px;
        height: 16px;
        accent-color: var(--panel-accent-strong);
        cursor: pointer;
      }
      input[type="number"]:focus,
      select:focus {
        border-color: var(--panel-accent-strong);
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.14);
      }
      :host([data-theme="light"]) input[type="number"]:focus,
      :host([data-theme="light"]) select:focus {
        box-shadow: 0 0 0 2px rgba(13, 148, 136, 0.14);
      }
      .hint {
        margin-top: 8px;
        font-size: 11px;
        color: var(--panel-muted);
      }
      .actions {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        padding: 0 14px 10px;
      }
      .update-banner {
        margin: 0 14px 12px;
        padding: 10px 12px;
        border-radius: 6px;
        background: var(--panel-bg-soft);
        border: 1px solid var(--panel-accent-strong);
      }
      .update-text {
        font-size: 12px;
        line-height: 1.45;
        word-break: break-word;
      }
      .update-actions {
        display: flex;
        gap: 8px;
        margin-top: 8px;
      }
      .update-btn {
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
      .update-btn.primary {
        border: 0;
        background: linear-gradient(135deg, var(--panel-accent), var(--panel-accent-strong));
        color: var(--panel-button-text);
      }
      .footer-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 0 14px 14px;
        font-size: 11px;
        color: var(--panel-muted);
      }
      .link-btn {
        font-family: inherit;
        border: 1px solid var(--panel-border);
        background: var(--panel-bg-soft);
        color: var(--panel-text);
        border-radius: 6px;
        padding: 4px 8px;
        cursor: pointer;
        font-size: 11px;
        white-space: nowrap;
      }
      .link-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
      .action-btn {
        font: inherit;
        border: 0;
        border-radius: 6px;
        padding: 10px 12px;
        cursor: pointer;
        font-weight: 700;
      }
      .action-btn.primary {
        background: linear-gradient(135deg, var(--panel-accent), var(--panel-accent-strong));
        color: var(--panel-button-text);
      }
      .action-btn.secondary {
        background: var(--panel-bg-soft);
        color: var(--panel-text);
        border: 1px solid var(--panel-border);
      }
    `;
  }

  function buildMarkup() {
    return `
      <style>${buildStyles()}</style>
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
  }

  function cacheUiRefs() {
    toggleBtnEl = root.querySelector('[data-role="toggle"]');
    statusEl = root.querySelector('[data-role="status"]');
    logsEl = root.querySelector('[data-role="logs"]');
    totalEl = root.querySelector('[data-role="total-viewed"]');
    visitedEl = root.querySelector('[data-role="visited-count"]');
    waitInputEl = root.querySelector('[data-role="wait-input"]');
    waitHintEl = root.querySelector('[data-role="wait-hint"]');
    listModeEl = root.querySelector('[data-role="list-mode"]');
    deepReadToggleEl = root.querySelector('[data-role="deep-read"]');
    themeToggleEl = root.querySelector('[data-role="theme"]');
    collapseToggleEl = root.querySelector('[data-role="collapse"]');
    checkUpdateBtnEl = root.querySelector('[data-role="check-update"]');
    versionLabelEl = root.querySelector('[data-role="version-label"]');
    updateBannerEl = root.querySelector('[data-role="update-banner"]');
    updateTextEl = root.querySelector('[data-role="update-text"]');
    updateApplyBtnEl = root.querySelector('[data-role="update-apply"]');
    updateDismissBtnEl = root.querySelector('[data-role="update-dismiss"]');
    panelBodyEl = root.querySelector('[data-role="panel-body"]');
  }

  function shouldIgnoreDragTarget(target) {
    return Boolean(target && target.closest && target.closest('button, input, textarea, select, a, label'));
  }

  function setPanelFixedPosition(left, top) {
    host.style.left = `${Math.round(left)}px`;
    host.style.top = `${Math.round(top)}px`;
    host.style.right = 'auto';
    host.style.bottom = 'auto';
  }

  function setDefaultPanelPosition() {
    if (!host) return;
    host.style.right = '16px';
    host.style.bottom = '16px';
    host.style.left = 'auto';
    host.style.top = 'auto';
  }

  function constrainPanelPosition(left, top) {
    const gap = CONFIG.panelViewportGapPx;
    const rect = host.getBoundingClientRect();
    const maxLeft = Math.max(gap, window.innerWidth - rect.width - gap);
    const maxTop = Math.max(gap, window.innerHeight - rect.height - gap);

    return {
      left: Math.round(clamp(left, gap, maxLeft)),
      top: Math.round(clamp(top, gap, maxTop)),
    };
  }

  function applyPanelPosition() {
    if (!host || !isValidPanelPosition(state.panelPosition)) {
      setDefaultPanelPosition();
      return;
    }
    const next = constrainPanelPosition(state.panelPosition.left, state.panelPosition.top);
    state.panelPosition = next;
    setPanelFixedPosition(next.left, next.top);
    saveState();
  }

  function keepPanelInViewport() {
    if (!host || !isValidPanelPosition(state.panelPosition)) return;
    const rect = host.getBoundingClientRect();
    const next = constrainPanelPosition(rect.left, rect.top);
    setPanelFixedPosition(next.left, next.top);
    state.panelPosition = next;
    saveState();
  }

  function bindPanelDrag() {
    const handle = root.querySelector('.header');
    if (!handle) return;

    let drag = null;

    handle.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || shouldIgnoreDragTarget(event.target)) return;

      const rect = host.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
      };

      host.setAttribute('data-dragging', 'true');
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

      const rect = host.getBoundingClientRect();
      state.panelPosition = constrainPanelPosition(rect.left, rect.top);
      saveState();
      setPanelFixedPosition(state.panelPosition.left, state.panelPosition.top);

      host.removeAttribute('data-dragging');
      if (handle.releasePointerCapture) handle.releasePointerCapture(event.pointerId);
      drag = null;
    };

    handle.addEventListener('pointermove', movePanel);
    handle.addEventListener('pointerup', finishDrag);
    handle.addEventListener('pointercancel', finishDrag);
    window.addEventListener('pointermove', movePanel);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    dragCleanup = () => {
      window.removeEventListener('pointermove', movePanel);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }

  function applyTheme() {
    if (!host) return;
    host.setAttribute('data-theme', state.theme);
  }

  function applyPanelCollapsed() {
    if (!host) return;
    host.setAttribute('data-collapsed', String(state.collapsed));
    if (panelBodyEl) panelBodyEl.hidden = state.collapsed;
  }

  function togglePanelCollapsed() {
    state.collapsed = !state.collapsed;
    saveState();
    applyPanelCollapsed();
    syncUi();
    requestAnimationFrame(keepPanelInViewport);
  }

  function bindUiEvents() {
    toggleBtnEl.addEventListener('click', () => {
      if (getIsTabActive()) {
        onStop();
      } else {
        onStart();
      }
    });

    root.querySelector('[data-role="reset"]').addEventListener('click', () => {
      onReset();
    });

    themeToggleEl.addEventListener('click', () => {
      onToggleTheme();
    });

    collapseToggleEl.addEventListener('click', () => {
      togglePanelCollapsed();
    });

    if (checkUpdateBtnEl) {
      checkUpdateBtnEl.addEventListener('click', () => {
        void updater.checkForUpdates({ manual: true });
      });
    }

    if (updateApplyBtnEl) {
      updateApplyBtnEl.addEventListener('click', () => {
        updater.applyUpdate();
      });
    }

    if (updateDismissBtnEl) {
      updateDismissBtnEl.addEventListener('click', () => {
        updater.dismissUpdate();
      });
    }

    waitInputEl.addEventListener('change', () => {
      onSetReviewWaitMs(waitInputEl.value);
    });

    waitInputEl.addEventListener('blur', () => {
      onSetReviewWaitMs(waitInputEl.value);
    });

    if (listModeEl) {
      listModeEl.addEventListener('change', () => {
        onSetListMode(listModeEl.value);
      });
    }

    if (deepReadToggleEl) {
      deepReadToggleEl.addEventListener('change', () => {
        onSetDeepRead(deepReadToggleEl.checked);
      });
    }

    bindPanelDrag();
  }

  function renderLogs() {
    if (!logsEl) return;
    if (!state.logs || state.logs.length === 0) {
      logsEl.textContent = '暂无运行日志';
      return;
    }
    logsEl.textContent = state.logs.slice(-4).join('\n');
  }

  function updateStatus(text) {
    state.statusText = text;
    if (statusEl) statusEl.textContent = text;
  }

  function syncUi() {
    if (!host) return;

    const tabActive = getIsTabActive();
    if (toggleBtnEl) toggleBtnEl.textContent = tabActive ? '停止' : '开始';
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

    const { checkingUpdate, updateFeedback, availableUpdate } = updater.getUiState();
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

    const fallbackStatus = tabActive
      ? getStandbyByLock()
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
      statusEl.textContent = (tabActive ? state.statusText : '') || fallbackStatus;
    }
    renderLogs();
  }

  function mount() {
    if (document.getElementById(CONFIG.panelId)) return false;

    host = document.createElement('div');
    host.id = CONFIG.panelId;
    host.setAttribute('data-theme', state.theme);
    root = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : host;
    root.innerHTML = buildMarkup();
    document.documentElement.appendChild(host);

    cacheUiRefs();
    bindUiEvents();
    applyTheme();
    applyPanelCollapsed();
    applyPanelPosition();
    syncUi();
    window.addEventListener('resize', keepPanelInViewport);
    return true;
  }

  function unmount() {
    window.removeEventListener('resize', keepPanelInViewport);
    if (dragCleanup) {
      dragCleanup();
      dragCleanup = null;
    }
    if (host && host.parentNode) {
      host.parentNode.removeChild(host);
    }
    host = null;
    root = null;
    toggleBtnEl = null;
    statusEl = null;
    logsEl = null;
    totalEl = null;
    visitedEl = null;
    waitInputEl = null;
    waitHintEl = null;
    listModeEl = null;
    deepReadToggleEl = null;
    themeToggleEl = null;
    collapseToggleEl = null;
    checkUpdateBtnEl = null;
    versionLabelEl = null;
    updateBannerEl = null;
    updateTextEl = null;
    updateApplyBtnEl = null;
    updateDismissBtnEl = null;
    panelBodyEl = null;
  }

  return {
    mount,
    unmount,
    syncUi,
    updateStatus,
    renderLogs,
    applyTheme,
    getHost: () => host,
    getShadowRoot: () => root,
  };
}
