import test from 'node:test';
import assert from 'node:assert/strict';

import {
  collectTopicLinks,
  detectGateState,
  findShowMoreControl,
  getTopicId,
  isListPage,
  isSafeShowMoreControl,
  isValidListUrl,
} from '../src/discourse.js';
import { createSafeStorage, createStore } from '../src/storage.js';
import { waitFor } from '../src/utils.js';

function makeEl({ tagName = 'DIV', attrs = {}, visible = true, closestMap = {}, textContent = '', classList = [] } = {}) {
  return {
    tagName,
    textContent,
    href: attrs.href ? new URL(attrs.href, 'https://linux.do').href : '',
    classList: { contains: (c) => classList.includes(c) },
    getAttribute: (k) => (Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null),
    getBoundingClientRect: () => (visible ? { width: 120, height: 24 } : { width: 0, height: 0 }),
    closest: (sel) => {
      for (const key of Object.keys(closestMap)) {
        if (sel.includes(key)) return closestMap[key];
      }
      return null;
    },
  };
}

test('getTopicId only matches same-origin /t/<slug>/<id> URLs', () => {
  assert.equal(getTopicId('https://linux.do/t/topic/12345', 'https://linux.do'), '12345');
  assert.equal(getTopicId('/t/my-topic/678/9', 'https://linux.do'), '678');
  assert.equal(getTopicId('https://linux.do/guidelines', 'https://linux.do'), '');
  assert.equal(getTopicId('https://linux.do/tos', 'https://linux.do'), '');
  assert.equal(getTopicId('https://evil.test/t/topic/12345', 'https://linux.do'), '');
});

test('isValidListUrl and isListPage match configured discovery paths only', () => {
  assert.equal(isValidListUrl('https://linux.do/unseen', 'https://linux.do'), true);
  assert.equal(isValidListUrl('https://linux.do/new?ascending=false', 'https://linux.do'), true);
  assert.equal(isValidListUrl('https://linux.do/guidelines', 'https://linux.do'), false);
  assert.equal(isListPage({ listMode: 'auto' }, '/unread'), true);
  assert.equal(isListPage({ listMode: 'auto' }, '/guidelines'), false);
  assert.equal(isListPage({ listMode: '/latest' }, '/latest'), true);
});

test('isSafeShowMoreControl rejects global notices, non-list links, and bottom dismiss buttons', () => {
  const guidelinesLink = makeEl({
    tagName: 'A',
    attrs: { href: '/guidelines' },
    closestMap: { '.global-notice': {} },
  });
  assert.equal(isSafeShowMoreControl(guidelinesLink, null, 'https://linux.do'), false);

  const globalTopicLink = makeEl({
    tagName: 'A',
    attrs: { href: '/t/rules/999' },
    closestMap: { '.global-notice': {} },
  });
  assert.equal(isSafeShowMoreControl(globalTopicLink, null, 'https://linux.do'), false);

  const tosInsideShowMore = makeEl({ tagName: 'A', attrs: { href: '/tos' } });
  assert.equal(isSafeShowMoreControl(tosInsideShowMore, null, 'https://linux.do'), false);

  const validHashLink = makeEl({ tagName: 'A', attrs: { href: '#' } });
  assert.equal(isSafeShowMoreControl(validHashLink, null, 'https://linux.do'), true);

  const validNewListLink = makeEl({ tagName: 'A', attrs: { href: '/new' } });
  assert.equal(isSafeShowMoreControl(validNewListLink, null, 'https://linux.do'), true);

  const validShowMoreBtn = makeEl({ tagName: 'BUTTON' });
  assert.equal(isSafeShowMoreControl(validShowMoreBtn, null, 'https://linux.do'), true);
});

test('findShowMoreControl skips global notice banner and finds genuine show-more control', () => {
  const badAlertLink = makeEl({
    tagName: 'A',
    attrs: { href: '/guidelines' },
    closestMap: { '.global-notice': {} },
  });
  const goodBanner = makeEl({ tagName: 'DIV' });
  const doc = {
    querySelectorAll(selector) {
      if (selector === '.show-more.has-topics a') return [badAlertLink];
      if (selector === '.show-more.has-topics .alert.alert-info') return [goodBanner];
      return [];
    },
  };
  assert.equal(findShowMoreControl(doc, null, 'https://linux.do'), goodBanner);
});

test('collectTopicLinks filters visited, skipped, global-notice links and prefers unread rows', () => {
  const storage = createSafeStorage(null);
  const store = createStore({ storage, isValidListUrl: () => true });
  store.rememberVisited('10');
  store.rememberSkipped('20');

  const visitedRowLink = makeEl({
    tagName: 'A',
    attrs: { href: 'https://linux.do/t/old/10' },
    closestMap: { '.topic-list-item': { classList: { contains: () => true } } },
  });
  const skippedLink = makeEl({ tagName: 'A', attrs: { href: 'https://linux.do/t/bad/20' } });
  const globalNoticeTopic = makeEl({
    tagName: 'A',
    attrs: { href: 'https://linux.do/t/notice/30' },
    closestMap: { '.global-notice': {} },
  });
  const readRowUnreadLocal = makeEl({
    tagName: 'A',
    attrs: { href: 'https://linux.do/t/read-row/40' },
    closestMap: { '.topic-list-item': { classList: { contains: (c) => c === 'visited' } } },
  });
  const freshUnreadLink = makeEl({
    tagName: 'A',
    attrs: { href: 'https://linux.do/t/fresh/50' },
    closestMap: { '.topic-list-item': { classList: { contains: () => false } } },
  });

  const doc = {
    querySelectorAll(selector) {
      if (selector === '#topic-list a.title[href*="/t/"]') {
        return [visitedRowLink, skippedLink, globalNoticeTopic, readRowUnreadLocal, freshUnreadLink];
      }
      return [];
    },
  };

  const links = collectTopicLinks({ store, doc, win: null, origin: 'https://linux.do' });
  assert.equal(links.length, 1);
  assert.equal(links[0], freshUnreadLink);
});

test('detectGateState identifies challenge, login hard-stop, and 429 rate-limit', () => {
  const cfDoc = {
    title: 'Just a moment...',
    querySelector: () => null,
    querySelectorAll: () => [],
    body: { classList: { contains: () => false }, textContent: '' },
  };
  assert.equal(detectGateState(cfDoc, { pathname: '/' }).type, 'challenge');

  const loginDoc = {
    title: 'Linux.do',
    querySelector: () => ({}),
    querySelectorAll: () => [],
    body: { classList: { contains: () => false }, textContent: '' },
  };
  assert.equal(detectGateState(loginDoc, { pathname: '/login' }).type, 'hard');

  const rateDoc = {
    title: 'Error',
    querySelector: () => null,
    querySelectorAll: () => [],
    body: { classList: { contains: () => false }, textContent: 'Error 429 Too Many Requests' },
  };
  assert.equal(detectGateState(rateDoc, { pathname: '/new' }).type, 'ratelimit');
});

test('waitFor batches multiple DOM mutations into a single animation frame check', async () => {
  let predicateCalls = 0;
  let observerCallback = null;
  let ready = false;

  class MockObserver {
    constructor(cb) {
      observerCallback = cb;
    }
    observe() {}
    disconnect() {}
  }

  const fakeWin = {
    MutationObserver: MockObserver,
    requestAnimationFrame: (cb) => setTimeout(cb, 10),
    cancelAnimationFrame: (id) => clearTimeout(id),
  };
  const fakeDoc = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => ({}),
  };

  const promise = waitFor(
    () => {
      predicateCalls += 1;
      return ready;
    },
    1000,
    { doc: fakeDoc, win: fakeWin, pollIntervalMs: 500 },
  );

  // Fire 20 synchronous DOM mutations before next frame
  for (let i = 0; i < 20; i += 1) {
    observerCallback();
  }
  ready = true;
  const result = await promise;
  assert.equal(result, true);
  // 1 initial check + 1 batched rAF check = 2 calls (not 21)
  assert.equal(predicateCalls, 2);
});
