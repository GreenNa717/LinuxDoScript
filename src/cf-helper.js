import { CONFIG } from './meta.js';
import { getOriginHostname, isVisible } from './utils.js';

export function isSubFrameWindow(pageWindow) {
  try {
    return pageWindow.top !== pageWindow;
  } catch {
    return true;
  }
}

export function isLinuxDoChallengeFrame(pageWindow) {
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

export function createFrameChallengeHelper(pageWindow) {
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

export function createTopGateBridge({ pageWindow, state, addLog }) {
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
