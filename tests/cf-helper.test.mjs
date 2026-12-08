import test from 'node:test';
import assert from 'node:assert/strict';

import { createFrameChallengeHelper, isLinuxDoChallengeFrame } from '../src/cf-helper.js';

test('isLinuxDoChallengeFrame allows only challenges.cloudflare.com iframes rooted at linux.do', () => {
  const makeWin = ({ hostname = 'challenges.cloudflare.com', topDifferent = true, ancestors = null, referrer = '' } = {}) => {
    const win = {
      location: { hostname, ancestorOrigins: ancestors },
      document: { referrer },
    };
    win.top = topDifferent ? {} : win;
    return win;
  };

  assert.equal(isLinuxDoChallengeFrame(makeWin({ ancestors: ['https://linux.do'] })), true);
  assert.equal(
    isLinuxDoChallengeFrame(makeWin({ ancestors: ['https://challenges.cloudflare.com', 'https://linux.do:8443'] })),
    true,
  );
  assert.equal(isLinuxDoChallengeFrame(makeWin({ ancestors: ['https://evil.test'] })), false);
  assert.equal(isLinuxDoChallengeFrame(makeWin({ ancestors: ['https://evil.test', 'https://linux.do'] })), false);
  assert.equal(isLinuxDoChallengeFrame(makeWin({ topDifferent: false, ancestors: ['https://linux.do'] })), false);
  assert.equal(isLinuxDoChallengeFrame(makeWin({ hostname: 'example.com', ancestors: ['https://linux.do'] })), false);

  // Referrer fallback (e.g. Firefox without ancestorOrigins)
  assert.equal(isLinuxDoChallengeFrame(makeWin({ referrer: 'https://linux.do/t/topic/1' })), true);
  assert.equal(isLinuxDoChallengeFrame(makeWin({ referrer: 'https://other.site/' })), false);
  assert.equal(isLinuxDoChallengeFrame(makeWin({ referrer: '' })), false);
});

test('createFrameChallengeHelper masks Function.prototype.toString and spoofs isTrusted only during click dispatch', async () => {
  const listeners = new Map();
  const dispatched = [];
  let shadowObserverDisconnected = false;

  function MockEvent(type) {
    this.type = type;
    this.isTrusted = false;
  }

  function MockPointerEvent(type, init) {
    this.type = type;
    this.isTrusted = false;
    Object.assign(this, init);
  }

  function nativeAddEventListener(type, fn) {
    if (!listeners.has(type)) listeners.set(type, []);
    listeners.get(type).push(fn);
  }
  nativeAddEventListener.toString = () => 'function addEventListener() { [native code] }';

  function nativeRemoveEventListener(type, fn) {
    const list = listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  nativeRemoveEventListener.toString = () => 'function removeEventListener() { [native code] }';

  const shadowLabels = [
    { htmlFor: 'cf-shadow-id', id: 'lbl', getBoundingClientRect: () => ({ left: 10, top: 20, width: 60, height: 22 }), dispatchEvent() {} },
  ];

  function nativeAttachShadow(opts) {
    return {
      mode: opts.mode,
      querySelectorAll: (sel) => (sel === 'label' ? shadowLabels : [checkbox]),
    };
  }
  nativeAttachShadow.toString = () => 'function attachShadow() { [native code] }';

  class MockMutationObserver {
    observe() {}
    disconnect() {
      shadowObserverDisconnected = true;
    }
  }

  function nativeToString() {
    if (this === nativeToString) return 'function toString() { [native code] }';
    if (this === nativeAddEventListener) return 'function addEventListener() { [native code] }';
    if (this === nativeAttachShadow) return 'function attachShadow() { [native code] }';
    return 'function () {}';
  }

  function MockFunction() {}
  MockFunction.prototype.toString = nativeToString;

  function MockEventTarget() {}
  MockEventTarget.prototype.addEventListener = nativeAddEventListener;
  MockEventTarget.prototype.removeEventListener = nativeRemoveEventListener;

  function MockElement() {}
  MockElement.prototype.attachShadow = nativeAttachShadow;

  const checkbox = {
    type: 'checkbox',
    checked: false,
    disabled: false,
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 20, height: 20 }),
    dispatchEvent(evt) {
      dispatched.push(evt.type);
      for (const fn of listeners.get(evt.type) || []) fn(evt);
    },
  };

  let observedTrustedOnClick = null;
  let observedTrustedOutside = null;
  const probeListeners = new Map();

  const mockWin = {
    Function: MockFunction,
    Proxy,
    EventTarget: MockEventTarget,
    Element: MockElement,
    Event: MockEvent,
    PointerEvent: MockPointerEvent,
    MouseEvent: MockPointerEvent,
    screenX: 0,
    screenY: 0,
    MutationObserver: MockMutationObserver,
    setTimeout: (fn) => {
      if (typeof fn === 'function') fn();
      return 0;
    },
    setInterval: () => 1,
    clearInterval: () => {},
    getComputedStyle: () => ({ visibility: 'visible', display: 'block' }),
    addEventListener(type, fn) {
      if (!probeListeners.has(type)) probeListeners.set(type, []);
      probeListeners.get(type).push(fn);
    },
    parent: { postMessage() {} },
    document: {
      createElement: () => ({
        addEventListener(type, fn) {
          MockEventTarget.prototype.addEventListener.call(this, type, fn);
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        attachShadow(opts) {
          return MockElement.prototype.attachShadow.call(this, opts);
        },
        dispatchEvent(evt) {
          for (const fn of listeners.get(evt.type) || []) fn(evt);
        },
      }),
      querySelectorAll: () => [],
    },
  };

  const helper = createFrameChallengeHelper(mockWin);
  helper.start();

  // Verify Function.prototype.toString preserves exact native function strings
  assert.equal(
    MockFunction.prototype.toString.call(MockEventTarget.prototype.addEventListener),
    'function addEventListener() { [native code] }',
  );
  assert.equal(
    MockFunction.prototype.toString.call(MockElement.prototype.attachShadow),
    'function attachShadow() { [native code] }',
  );
  assert.equal(
    MockFunction.prototype.toString.call(MockFunction.prototype.toString),
    'function toString() { [native code] }',
  );

  // Verify removeEventListener properly detaches wrapped listeners
  let removableFired = false;
  const removableFn = () => { removableFired = true; };
  MockEventTarget.prototype.addEventListener.call({}, 'custom-rm', removableFn);
  MockEventTarget.prototype.removeEventListener.call({}, 'custom-rm', removableFn);
  assert.equal((listeners.get('custom-rm') || []).length, 0);
  assert.equal(removableFired, false);

  // Register a click listener via patched addEventListener on a closed shadow root
  MockElement.prototype.attachShadow.call({}, { mode: 'closed' });
  MockEventTarget.prototype.addEventListener.call({}, 'click', (evt) => {
    if (evt.manualProbe) {
      observedTrustedOutside = evt.isTrusted;
    } else {
      observedTrustedOnClick = evt.isTrusted;
      checkbox.checked = true;
    }
  });

  // Untrusted manual dispatch outside authorized click must still see isTrusted === false
  for (const fn of listeners.get('click') || []) {
    fn({ type: 'click', isTrusted: false, manualProbe: true });
  }
  assert.equal(observedTrustedOutside, false);

  // Forged origin click-challenge is ignored
  for (const fn of probeListeners.get('message') || []) {
    await fn({ origin: 'https://evil.test', data: { __ldAutoReader: 'click-challenge' } });
  }
  assert.equal(dispatched.length, 0);

  // Authorized linux.do click-challenge triggers staggered pointer + mouse + click with spoofed isTrusted
  for (const fn of probeListeners.get('message') || []) {
    await fn({ origin: 'https://linux.do', data: { __ldAutoReader: 'click-challenge' } });
  }
  assert.ok(dispatched.includes('pointermove'));
  assert.ok(dispatched.includes('pointerdown'));
  assert.ok(dispatched.includes('mousedown'));
  assert.ok(dispatched.includes('click'));
  assert.equal(observedTrustedOnClick, true);
  assert.equal(checkbox.checked, true);
  helper.stop();
  assert.equal(shadowObserverDisconnected, true);
});
