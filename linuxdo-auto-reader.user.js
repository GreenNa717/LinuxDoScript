// ==UserScript==
// @name         Linux.do Auto Reader
// @namespace    https://linux.do/
// @version      2.0.2
// @description  全自动浏览 Linux.do 未读帖子，支持多列表智能轮换、长帖深读（连续懒加载下拉刷楼层）、跨标签页原子互斥、Cloudflare 人机验证跨站隔离与框架内辅助点击、可恢复风控/限流自动冷却续跑、自适应阅读滚动、Shadow DOM 数据看板与增量更新检测。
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

  const __factories = Object.create(null);
  const __cache = Object.create(null);
  function __require(id) {
    if (Object.prototype.hasOwnProperty.call(__cache, id)) return __cache[id];
    if (!Object.prototype.hasOwnProperty.call(__factories, id)) {
      throw new Error(`Unknown module: ${id}`);
    }
    return (__cache[id] = __factories[id]());
  }

  // === module: ./meta.js ===
  __factories['./meta.js'] = function () {
    const VERSION = '2.0.2';

    const CONFIG = {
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
      spaNavigateTimeoutMs: 4000,
      hiddenSpaNavigateTimeoutMs: 7000,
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
      logFlushDelayMs: 1200,
      version: VERSION,
      updateCheckUrls: [
        'https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js',
        'https://github.com/GreenNa717/LinuxDoScript/raw/refs/heads/main/linuxdo-auto-reader.user.js',
      ],
      downloadUrl: 'https://raw.githubusercontent.com/GreenNa717/LinuxDoScript/main/linuxdo-auto-reader.user.js',
      updateHeadRangeBytes: 3072,
      updateCheckIntervalMs: 6 * 60 * 60 * 1000,
      updateCheckTimeoutMs: 10000,
      panelId: 'ld-auto-reader-panel',
      panelViewportGapPx: 8,
    };

    const KEY_STATE = 'ld-auto-reader-state';
    const KEY_VISITED = 'ld-auto-reader-visited';
    const KEY_SKIPPED = 'ld-auto-reader-skipped';
    const KEY_LOCK = 'ld-auto-reader-lock';
    const KEY_TAB_ACTIVE = 'ld-auto-reader-tab-active';
    const LOCK_RESOURCE_NAME = 'ld-auto-reader-controller-lock';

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
    return { VERSION, CONFIG, KEY_STATE, KEY_VISITED, KEY_SKIPPED, KEY_LOCK, KEY_TAB_ACTIVE, LOCK_RESOURCE_NAME, TOPIC_LINK_SELECTORS, TOPIC_POST_SELECTOR, TOPIC_ERROR_SELECTOR, TOPIC_ERROR_TEXT_RE, SHOW_MORE_SELECTORS, NON_LIST_CONTAINER_SELECTOR, CHALLENGE_SELECTORS, CHALLENGE_TITLE_RE };
  };

  // === module: ./utils.js ===
  __factories['./utils.js'] = function () {
    function clamp(value, min, max) {
      return Math.min(Math.max(value, min), max);
    }

    function randomInt(min, max) {
      const low = Math.ceil(min);
      const high = Math.floor(max);
      if (high <= low) return low;
      return Math.floor(Math.random() * (high - low + 1)) + low;
    }

    function formatWaitMs(ms) {
      return `${Math.round(ms / 1000)} 秒`;
    }

    function getOriginHostname(origin) {
      try {
        return new URL(origin).hostname;
      } catch {
        return '';
      }
    }

    function isVisible(el, win = typeof window !== 'undefined' ? window : null) {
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

    function wait(ms, isActive = () => true, activeWaitCancels = null) {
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

    function waitFor(predicate, timeoutMs, options = {}) {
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
    return { clamp, randomInt, formatWaitMs, getOriginHostname, isVisible, wait, waitFor };
  };

  // === module: ./cf-helper.js ===
  __factories['./cf-helper.js'] = function () {
    const { CONFIG } = __require('./meta.js');
    const { getOriginHostname, isVisible } = __require('./utils.js');
    function isSubFrameWindow(pageWindow) {
      try {
        return pageWindow.top !== pageWindow;
      } catch {
        return true;
      }
    }

    function isLinuxDoChallengeFrame(pageWindow) {
      const loc = pageWindow && pageWindow.location;
      if (!loc || loc.hostname !== 'challenges.cloudflare.com' || !isSubFrameWindow(pageWindow)) {
        return false;
      }
      try {
        const ancestors = loc.ancestorOrigins;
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
        // 读取 ancestorOrigins 失败时回退 referrer 检查
      }
      const ref = pageWindow.document ? pageWindow.document.referrer : '';
      return getOriginHostname(ref) === 'linux.do';
    }

    function createFrameChallengeHelper(pageWindow) {
      let frameHelperStarted = false;
      let frameTrustedPatchInstalled = false;
      let frameTrustedPatchEffective = false;
      let frameShadowPatchInstalled = false;
      let frameShadowPatchEffective = false;
      let frameToStringPatchInstalled = false;
      let frameAuthorizedUntil = 0;
      let frameAuthorizedAt = 0;
      let frameParentOrigin = '';
      let frameSpoofTrusted = false;
      let frameNoWidgetLogged = false;
      let helloTimerId = null;
      let docObserver = null;
      let clickInFlight = false;
      const shadowObservers = [];
      const frameShadowRoots = [];
      const frameClickRecords = new WeakMap();
      const maskedNativeStrings = new WeakMap();
      const wrappedListenerMap = new WeakMap();

      function installToStringMask() {
        if (frameToStringPatchInstalled) return;
        const FnCtor = pageWindow.Function || Function;
        const ProxyCtor = pageWindow.Proxy || Proxy;
        if (!FnCtor || !FnCtor.prototype || typeof FnCtor.prototype.toString !== 'function' || typeof ProxyCtor !== 'function') {
          return;
        }
        const originalToString = FnCtor.prototype.toString;
        const originalToStringText = originalToString.call(originalToString);
        const wrappedToString = new ProxyCtor(originalToString, {
          apply(target, thisArg, args) {
            if (thisArg && (typeof thisArg === 'function' || typeof thisArg === 'object')) {
              const masked = maskedNativeStrings.get(thisArg);
              if (typeof masked === 'string') {
                return masked;
              }
            }
            return Reflect.apply(target, thisArg, args);
          },
        });
        maskedNativeStrings.set(wrappedToString, originalToStringText);
        FnCtor.prototype.toString = wrappedToString;
        frameToStringPatchInstalled = true;
      }

      function registerMaskedFunction(proxyFn, originalFn) {
        try {
          const fnProto = pageWindow.Function && pageWindow.Function.prototype;
          const str = fnProto && typeof fnProto.toString === 'function'
            ? fnProto.toString.call(originalFn)
            : String(originalFn);
          maskedNativeStrings.set(proxyFn, str);
        } catch {
          // 忽略无法读取原始签名的函数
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

      function installTrustedEventPatch() {
        if (frameTrustedPatchInstalled) return;
        if (!pageWindow.EventTarget || !pageWindow.EventTarget.prototype) return;
        const ProxyCtor = pageWindow.Proxy || Proxy;
        if (typeof ProxyCtor !== 'function') return;
        const proto = pageWindow.EventTarget.prototype;
        const originalAdd = proto.addEventListener;
        if (typeof originalAdd !== 'function') return;

        installToStringMask();

        const wrappedAdd = new ProxyCtor(originalAdd, {
          apply(target, thisArg, args) {
            const listener = args[1];
            if (typeof listener === 'function') {
              let wrappedListener = wrappedListenerMap.get(listener);
              if (!wrappedListener) {
                wrappedListener = new ProxyCtor(listener, {
                  apply(fn, that, handlerArgs) {
                    if (frameSpoofTrusted && handlerArgs.length > 0 && handlerArgs[0]) {
                      handlerArgs[0] = wrapTrustedEvent(handlerArgs[0]);
                    }
                    return Reflect.apply(fn, that, handlerArgs);
                  },
                });
                registerMaskedFunction(wrappedListener, listener);
                wrappedListenerMap.set(listener, wrappedListener);
              }
              args[1] = wrappedListener;
            }
            return Reflect.apply(target, thisArg, args);
          },
        });
        registerMaskedFunction(wrappedAdd, originalAdd);
        proto.addEventListener = wrappedAdd;

        const originalRemove = proto.removeEventListener;
        if (typeof originalRemove === 'function') {
          const wrappedRemove = new ProxyCtor(originalRemove, {
            apply(target, thisArg, args) {
              const listener = args[1];
              if (typeof listener === 'function') {
                const wrapped = wrappedListenerMap.get(listener);
                if (wrapped) args[1] = wrapped;
              }
              return Reflect.apply(target, thisArg, args);
            },
          });
          registerMaskedFunction(wrappedRemove, originalRemove);
          proto.removeEventListener = wrappedRemove;
        }

        frameTrustedPatchInstalled = true;

        try {
          let probeTrusted = false;
          const probe = pageWindow.document.createElement('div');
          const probeHandler = (event) => {
            probeTrusted = event.isTrusted === true;
          };
          probe.addEventListener('ld-auto-reader-probe', probeHandler);
          frameSpoofTrusted = true;
          try {
            probe.dispatchEvent(new pageWindow.Event('ld-auto-reader-probe'));
          } finally {
            frameSpoofTrusted = false;
          }
          if (typeof probe.removeEventListener === 'function') {
            probe.removeEventListener('ld-auto-reader-probe', probeHandler);
          }
          frameTrustedPatchEffective = probeTrusted;
        } catch {
          frameTrustedPatchEffective = false;
        }
      }

      function watchFrameShadowRoot(shadow) {
        if (!shadow || frameShadowRoots.includes(shadow)) return;
        frameShadowRoots.push(shadow);
        void tryClickChallengeCheckbox();
        try {
          const observer = new pageWindow.MutationObserver(() => {
            void tryClickChallengeCheckbox();
          });
          observer.observe(shadow, { childList: true, subtree: true });
          shadowObservers.push(observer);
        } catch {
          // 忽略不可观察的阴影根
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

        installToStringMask();

        const wrappedAttach = new ProxyCtor(originalAttach, {
          apply(target, thisArg, args) {
            const shadow = Reflect.apply(target, thisArg, args);
            watchFrameShadowRoot(shadow);
            return shadow;
          },
        });
        registerMaskedFunction(wrappedAttach, originalAttach);
        proto.attachShadow = wrappedAttach;
        frameShadowPatchInstalled = true;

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

      function findChallengeLabel(input) {
        try {
          if (input.closest) {
            const wrapped = input.closest('label');
            if (wrapped) return wrapped;
          }
          if (input.id) {
            const roots = [];
            if (typeof input.getRootNode === 'function') {
              const rootNode = input.getRootNode();
              if (rootNode && typeof rootNode.querySelectorAll === 'function') roots.push(rootNode);
            }
            for (const shadow of frameShadowRoots) {
              if (shadow && !roots.includes(shadow)) roots.push(shadow);
            }
            if (pageWindow.document && !roots.includes(pageWindow.document)) {
              roots.push(pageWindow.document);
            }
            for (const root of roots) {
              for (const label of root.querySelectorAll('label')) {
                if (label.htmlFor === input.id) return label;
              }
            }
          }
        } catch {
          // 忽略
        }
        return null;
      }

      function pauseFrameStep(ms) {
        const timerFn = pageWindow.setTimeout || setTimeout;
        return new Promise((resolve) => timerFn(resolve, ms));
      }

      function jitterDelay(minMs, maxMs) {
        return Math.floor(minMs + Math.random() * (maxMs - minMs + 1));
      }

      async function dispatchTrustedClick(element) {
        try {
          const rect = element.getBoundingClientRect();
          const targetWidth = Math.min(rect.width || 0, 300);
          const jitterX = (Math.random() - 0.5) * Math.min(6, targetWidth * 0.25);
          const jitterY = (Math.random() - 0.5) * Math.min(6, (rect.height || 0) * 0.25);
          const clientX = Math.round(rect.left + targetWidth / 2 + jitterX);
          const clientY = Math.round(rect.top + (rect.height || 0) / 2 + jitterY);
          const winScreenX = Number(pageWindow.screenX) || 0;
          const winScreenY = Number(pageWindow.screenY) || 0;

          const buildEventInit = (cx, cy, overrides = {}) => ({
            bubbles: true,
            cancelable: true,
            composed: true,
            view: pageWindow,
            clientX: cx,
            clientY: cy,
            screenX: Math.round(winScreenX + cx),
            screenY: Math.round(winScreenY + cy),
            button: 0,
            buttons: 0,
            detail: 1,
            pointerId: 1,
            pointerType: 'mouse',
            isPrimary: true,
            ...overrides,
          });

          const PointerCtor = pageWindow.PointerEvent;
          const MouseCtor = pageWindow.MouseEvent;
          const fire = (type, Ctor, cx, cy, overrides = {}) => {
            if (typeof Ctor !== 'function') return false;
            // 仅在同步派发单个合成事件期间开启标志，绝不跨越异步等待
            frameSpoofTrusted = true;
            try {
              element.dispatchEvent(new Ctor(type, buildEventInit(cx, cy, overrides)));
              return true;
            } catch {
              return false;
            } finally {
              frameSpoofTrusted = false;
            }
          };

          if (PointerCtor) {
            const approachX = Math.max(0, clientX - Math.round(8 + Math.random() * 12));
            const approachY = Math.max(0, clientY - Math.round(4 + Math.random() * 8));
            fire('pointerover', PointerCtor, approachX, approachY);
            fire('pointerenter', PointerCtor, approachX, approachY, { bubbles: false });
            await pauseFrameStep(jitterDelay(15, 35));
            fire('pointermove', PointerCtor, Math.round((approachX + clientX) / 2), Math.round((approachY + clientY) / 2));
            await pauseFrameStep(jitterDelay(15, 30));
            fire('pointermove', PointerCtor, clientX, clientY);
            await pauseFrameStep(jitterDelay(12, 25));
            fire('pointerdown', PointerCtor, clientX, clientY, { buttons: 1 });
          }
          fire('mousedown', MouseCtor || PointerCtor, clientX, clientY, { buttons: 1 });
          await pauseFrameStep(jitterDelay(35, 75));
          if (PointerCtor) {
            fire('pointerup', PointerCtor, clientX, clientY);
          }
          fire('mouseup', MouseCtor || PointerCtor, clientX, clientY);
          return fire('click', PointerCtor || MouseCtor, clientX, clientY);
        } catch {
          frameSpoofTrusted = false;
          return false;
        }
      }

      async function clickChallengeControl(input) {
        let target = 'input';
        await dispatchTrustedClick(input);
        if (!input.checked) {
          const label = findChallengeLabel(input);
          if (label) {
            target = 'label';
            await dispatchTrustedClick(label);
          }
        }
        return { target, checked: Boolean(input.checked) };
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

      function scheduleFrameClickStateReport(input) {
        try {
          const timerFn = pageWindow.setTimeout || setTimeout;
          timerFn(() => {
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

      async function tryClickChallengeCheckbox() {
        if (clickInFlight || !frameAuthorizedUntil || Date.now() > frameAuthorizedUntil) return;

        const inputs = collectFrameCheckboxInputs();
        if (inputs.length === 0) {
          if (!frameNoWidgetLogged && frameAuthorizedAt && Date.now() - frameAuthorizedAt > 3000) {
            frameNoWidgetLogged = true;
            postChallengeFrameStatus('no-widget');
          }
          return;
        }

        const visibleInputs = inputs.filter((input) => isVisible(input, pageWindow));
        const input = visibleInputs[0] || inputs[0];
        if (!input || input.disabled) return;

        const record = frameClickRecords.get(input) || { count: 0, lastAt: 0 };
        if (record.count >= CONFIG.frameClickMaxPerInput) return;
        if (Date.now() - record.lastAt < CONFIG.frameClickRetryMs) return;
        record.count += 1;
        record.lastAt = Date.now();
        frameClickRecords.set(input, record);

        if (input.checked) {
          try {
            input.checked = false;
          } catch {
            // 忽略只读状态
          }
        }

        clickInFlight = true;
        try {
          const result = await clickChallengeControl(input);
          postChallengeFrameStatus('clicked', {
            target: result.target,
            checked: Boolean(input.checked),
            aria: input.getAttribute ? String(input.getAttribute('aria-label') || '') : '',
            inputVisible: isVisible(input, pageWindow),
            attempt: record.count,
          });
          scheduleFrameClickStateReport(input);
        } finally {
          clickInFlight = false;
        }
      }

      function sendChallengeFrameHello() {
        try {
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

      function handleChallengeFrameAuthMessage(event) {
        if (getOriginHostname(event.origin) !== 'linux.do') return;
        const data = event.data;
        if (!data || typeof data !== 'object' || data.__ldAutoReader !== 'click-challenge') return;

        frameParentOrigin = event.origin;
        frameAuthorizedUntil = Date.now() + CONFIG.frameAuthTtlMs;
        frameAuthorizedAt = Date.now();
        return tryClickChallengeCheckbox();
      }

      function start() {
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
        const intervalFn = pageWindow.setInterval || setInterval;
        helloTimerId = intervalFn(sendChallengeFrameHello, CONFIG.frameHelloIntervalMs);
        try {
          docObserver = new pageWindow.MutationObserver(() => {
            void tryClickChallengeCheckbox();
          });
          docObserver.observe(pageWindow.document, { childList: true, subtree: true });
        } catch {
          // 忽略观察失败
        }
      }

      function stop() {
        if (helloTimerId !== null) {
          const clearFn = pageWindow.clearInterval || clearInterval;
          clearFn(helloTimerId);
          helloTimerId = null;
        }
        if (docObserver) {
          docObserver.disconnect();
          docObserver = null;
        }
        while (shadowObservers.length > 0) {
          const obs = shadowObservers.pop();
          try {
            obs.disconnect();
          } catch {
            // 忽略
          }
        }
        frameHelperStarted = false;
      }

      return {
        start,
        stop,
        installTrustedEventPatch,
        installAttachShadowPatch,
        tryClickChallengeCheckbox,
        getDiagnostics: () => ({
          frameTrustedPatchEffective,
          frameShadowPatchEffective,
          frameToStringPatchInstalled,
        }),
      };
    }

    function createTopGateBridge({ pageWindow, state, addLog }) {
      const challengeFrameSources = new Map();
      let gateAutoClickTimerId = null;
      let gateAutoClickRound = 0;
      let gateAutoClickExhausted = false;
      let gateAutoClickSentLogged = false;
      let gateAutoClickNoFrameLogged = false;
      let frameStatusLogged = false;
      let frameFirstClickChecked = null;
      let frameStateReported = false;
      let frameCheckedLogged = false;
      let challengeFrameHelloLogged = false;
      let topMessageListenerInstalled = false;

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

      function tickGateAutoClick() {
        if (!state.running || !state.waitingGateReason) {
          stopAutoClick();
          return;
        }
        if (gateAutoClickRound >= CONFIG.gateAutoClickMaxRounds) {
          gateAutoClickExhausted = true;
          stopAutoClick(false);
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

      function startAutoClick() {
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

      function stopAutoClick(resetExhausted = true) {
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
              startAutoClick();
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

      function installListener() {
        if (topMessageListenerInstalled) return;
        topMessageListenerInstalled = true;
        pageWindow.addEventListener('message', handleChallengeFrameMessage);
      }

      return {
        installListener,
        startAutoClick,
        stopAutoClick,
        handleChallengeFrameMessage,
      };
    }
    return { isSubFrameWindow, isLinuxDoChallengeFrame, createFrameChallengeHelper, createTopGateBridge };
  };

  // === module: ./discourse.js ===
  __factories['./discourse.js'] = function () {
    const { CHALLENGE_SELECTORS, CHALLENGE_TITLE_RE, CONFIG, NON_LIST_CONTAINER_SELECTOR, SHOW_MORE_SELECTORS, TOPIC_ERROR_SELECTOR, TOPIC_ERROR_TEXT_RE, TOPIC_LINK_SELECTORS, TOPIC_POST_SELECTOR } = __require('./meta.js');
    const { clamp, formatWaitMs, isVisible, randomInt, wait, waitFor } = __require('./utils.js');
    function getTopicId(url, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
      try {
        const parsed = new URL(url, origin);
        if (parsed.origin !== origin) return '';
        const match = parsed.pathname.match(/^\/t\/[^/]+\/(\d+)(?:\/|$)/);
        return match ? match[1] : '';
      } catch {
        return '';
      }
    }

    function isValidListUrl(url, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
      try {
        const parsed = new URL(url, origin);
        if (parsed.origin !== origin) return false;
        return CONFIG.listPaths.some((path) => parsed.pathname === path || parsed.pathname.startsWith(`${path}/`));
      } catch {
        return false;
      }
    }

    function getActiveListPath(state) {
      if (state.listMode === 'auto') {
        return CONFIG.autoListPaths[state.listPathIndex] || CONFIG.autoListPaths[0];
      }
      return state.listMode;
    }

    function pickListUrl(state, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
      const path = getActiveListPath(state) || '/unseen';
      return new URL(path, origin).href;
    }

    function isListPage(state, pathname = typeof location !== 'undefined' ? location.pathname : '/') {
      const allowedPaths = state.listMode === 'auto' ? CONFIG.autoListPaths : [state.listMode];
      return allowedPaths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
    }

    function isTopicPage(href = typeof location !== 'undefined' ? location.href : '', origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
      return Boolean(getTopicId(href, origin));
    }

    function isSafeShowMoreControl(el, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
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

    function findShowMoreControl(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
      if (!doc) return null;
      for (const selector of SHOW_MORE_SELECTORS) {
        for (const el of doc.querySelectorAll(selector)) {
          if (isSafeShowMoreControl(el, win, origin)) return el;
        }
      }
      return null;
    }

    function hasMainOutletContent(doc = typeof document !== 'undefined' ? document : null) {
      if (!doc) return false;
      return Boolean(doc.querySelector('#main-outlet, .topic-list, .topic-post, #post_1'));
    }

    function detectGateState(doc = typeof document !== 'undefined' ? document : null, loc = typeof location !== 'undefined' ? location : null) {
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

    function findTopicRetryButton(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null) {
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

    function detectTopicError(doc = typeof document !== 'undefined' ? document : null) {
      if (!doc) return false;
      if (doc.querySelector(TOPIC_POST_SELECTOR)) return false;
      if (doc.querySelector(TOPIC_ERROR_SELECTOR)) return true;
      const outlet = doc.querySelector('#main-outlet');
      if (outlet && TOPIC_ERROR_TEXT_RE.test(outlet.textContent || '')) return true;
      return false;
    }

    function queryTopicLinks(doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do') {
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

    function collectTopicLinks({ store, doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null, origin = typeof location !== 'undefined' ? location.origin : 'https://linux.do' }) {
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

    function findListNavLink(targetPath, doc = typeof document !== 'undefined' ? document : null, win = typeof window !== 'undefined' ? window : null) {
      if (!doc) return null;
      const candidates = doc.querySelectorAll(`a[href="${targetPath}"], a[href^="${targetPath}?"]`);
      for (const link of candidates) {
        if (isVisible(link, win)) return link;
      }
      return null;
    }

    function computeJitteredWaitMs(baseWaitMs) {
      const min = Math.max(CONFIG.minReviewWaitMs, Math.round(baseWaitMs * CONFIG.waitJitterMinRatio));
      const max = Math.min(CONFIG.maxReviewWaitMs, Math.round(baseWaitMs * CONFIG.waitJitterMaxRatio));
      if (max <= min) return baseWaitMs;
      return randomInt(min, max);
    }

    function createDiscourseNavigator({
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
      onHiddenPause,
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

        // 选择单条最可靠的 SPA 路由策略触发并等待到达，避免超时后连按多套路由
        let triggeredSpa = false;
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
            triggeredSpa = true;
          }
        } catch {
          triggeredSpa = false;
        }

        if (!triggeredSpa) {
          try {
            const discourseUrl = pageWindow.Discourse?.URL || pageWindow.require?.('discourse/lib/url')?.default;
            if (discourseUrl && typeof discourseUrl.routeTo === 'function') {
              discourseUrl.routeTo(targetPath);
              triggeredSpa = true;
            }
          } catch {
            triggeredSpa = false;
          }
        }

        if (!triggeredSpa) {
          const navLink = findListNavLink(targetPath);
          if (navLink) {
            try {
              navLink.click();
              triggeredSpa = true;
            } catch {
              triggeredSpa = false;
            }
          }
        }

        if (triggeredSpa) {
          return waitArrival();
        }

        const lastSpaListUrl = getLastSpaListUrl();
        if (lastSpaListUrl && isValidListUrl(lastSpaListUrl) && isTopicPage() && window.history.length > 1) {
          try {
            window.history.back();
            return waitArrival(1800);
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
        const nextLink = links[randomInt(0, Math.min(2, links.length - 1))];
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
          window.scrollTo({ top: nextTop, behavior: 'smooth' });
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

        if (document.visibilityState === 'hidden') {
          // 后台标签页无法触发 Discourse ScreenTrack 真实阅读心跳，暂停等待切回前台再继续计数
          if (typeof onHiddenPause === 'function') {
            onHiddenPause(topicId);
          }
          return false;
        }

        if (state.deepRead) {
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
              window.scrollTo({ top: nextTop, behavior: 'smooth' });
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
    return { getTopicId, isValidListUrl, getActiveListPath, pickListUrl, isListPage, isTopicPage, isSafeShowMoreControl, findShowMoreControl, hasMainOutletContent, detectGateState, findTopicRetryButton, detectTopicError, queryTopicLinks, collectTopicLinks, findListNavLink, computeJitteredWaitMs, createDiscourseNavigator };
  };

  // === module: ./storage.js ===
  __factories['./storage.js'] = function () {
    const { CONFIG, KEY_SKIPPED, KEY_STATE, KEY_VISITED } = __require('./meta.js');
    const { clamp } = __require('./utils.js');
    function createSafeStorage(win = typeof window !== 'undefined' ? window : null) {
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

    function loadJson(storage, key, fallback) {
      try {
        const raw = storage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw);
      } catch {
        return fallback;
      }
    }

    function saveJson(storage, key, value) {
      try {
        return storage.setItem(key, JSON.stringify(value)) !== false;
      } catch {
        return false;
      }
    }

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

    function isValidPanelPosition(position) {
      return Boolean(
        position
          && typeof position.left === 'number'
          && typeof position.top === 'number'
          && Number.isFinite(position.left)
          && Number.isFinite(position.top),
      );
    }

    function normalizeStateObject(target, isValidListUrl) {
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

    function createStore({ storage, isValidListUrl }) {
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
    return { createSafeStorage, loadJson, saveJson, createDefaultState, isValidPanelPosition, normalizeStateObject, createStore };
  };

  // === module: ./lock.js ===
  __factories['./lock.js'] = function () {
    const { loadJson, saveJson } = __require('./storage.js');
    function createLockManager({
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
    return { createLockManager };
  };

  // === module: ./panel.js ===
  __factories['./panel.js'] = function () {
    const { CONFIG } = __require('./meta.js');
    const { isValidPanelPosition } = __require('./storage.js');
    const { clamp, formatWaitMs } = __require('./utils.js');
    function createPanelController({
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
      doc = typeof document !== 'undefined' ? document : null,
      win = typeof window !== 'undefined' ? window : null,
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
        const maxLeft = Math.max(gap, win.innerWidth - rect.width - gap);
        const maxTop = Math.max(gap, win.innerHeight - rect.height - gap);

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

        win.addEventListener('pointermove', movePanel);
        win.addEventListener('pointerup', finishDrag);
        win.addEventListener('pointercancel', finishDrag);
        dragCleanup = () => {
          win.removeEventListener('pointermove', movePanel);
          win.removeEventListener('pointerup', finishDrag);
          win.removeEventListener('pointercancel', finishDrag);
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
        if (win && typeof win.requestAnimationFrame === 'function') {
          win.requestAnimationFrame(keepPanelInViewport);
        }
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
        if (!doc || doc.getElementById(CONFIG.panelId)) return false;

        host = doc.createElement('div');
        host.id = CONFIG.panelId;
        host.setAttribute('data-theme', state.theme);
        root = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : host;
        root.innerHTML = buildMarkup();
        doc.documentElement.appendChild(host);

        cacheUiRefs();
        bindUiEvents();
        applyTheme();
        applyPanelCollapsed();
        applyPanelPosition();
        syncUi();
        win.addEventListener('resize', keepPanelInViewport);
        return true;
      }

      function unmount() {
        if (win) win.removeEventListener('resize', keepPanelInViewport);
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
    return { createPanelController };
  };

  // === module: ./updater.js ===
  __factories['./updater.js'] = function () {
    const { CONFIG } = __require('./meta.js');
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

    function fetchRemoteText(url, timeoutMs, extraHeaders = {}, transport = {}) {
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

    async function fetchLatestRemoteMeta(transport = {}) {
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

    function createUpdater({ state, saveState, addLog, syncUi }) {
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
    return { getCurrentVersion, parseUserscriptMeta, compareVersions, fetchRemoteText, fetchLatestRemoteMeta, createUpdater };
  };

  // === module: ./runner.js ===
  __factories['./runner.js'] = function () {
    const { createTopGateBridge } = __require('./cf-helper.js');
    const { createDiscourseNavigator, detectGateState, hasMainOutletContent, isListPage, isTopicPage, isValidListUrl, pickListUrl } = __require('./discourse.js');
    const { createLockManager } = __require('./lock.js');
    const { CONFIG, KEY_LOCK, KEY_STATE, KEY_TAB_ACTIVE, LOCK_RESOURCE_NAME } = __require('./meta.js');
    const { createPanelController } = __require('./panel.js');
    const { createSafeStorage, createStore, loadJson } = __require('./storage.js');
    const { createUpdater, getCurrentVersion } = __require('./updater.js');
    const { clamp, formatWaitMs, randomInt, wait, waitFor } = __require('./utils.js');
    const hookedHistories = new WeakSet();

    function createRunnerController(pageWindow, deps = {}) {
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

    function startLinuxDoRunner(pageWindow) {
      const controller = createRunnerController(pageWindow);
      controller.init();
      return controller;
    }
    return { createRunnerController, startLinuxDoRunner };
  };

  // === entry: ./main.js ===
  const { createFrameChallengeHelper, isLinuxDoChallengeFrame, isSubFrameWindow } = __require('./cf-helper.js');
  const { startLinuxDoRunner } = __require('./runner.js');
  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

  const isChallengeFrameContext = isLinuxDoChallengeFrame(pageWindow);
  const isLinuxDoTopContext = pageWindow.location && pageWindow.location.hostname === 'linux.do' && !isSubFrameWindow(pageWindow);

  if (isChallengeFrameContext) {
    createFrameChallengeHelper(pageWindow).start();
  } else if (isLinuxDoTopContext) {
    startLinuxDoRunner(pageWindow);
  }
})();
