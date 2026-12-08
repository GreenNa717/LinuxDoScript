export const VERSION = '2.0.0';

export const USERSCRIPT_HEADER = `// ==UserScript==
// @name         Linux.do Auto Reader
// @namespace    https://linux.do/
// @version      ${VERSION}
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
// ==/UserScript==`;

export const CONFIG = {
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
  spaNavigateTimeoutMs: 2500,
  hiddenSpaNavigateTimeoutMs: 6000,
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

export const KEY_STATE = 'ld-auto-reader-state';
export const KEY_VISITED = 'ld-auto-reader-visited';
export const KEY_SKIPPED = 'ld-auto-reader-skipped';
export const KEY_LOCK = 'ld-auto-reader-lock';
export const LOCK_RESOURCE_NAME = 'ld-auto-reader-controller-lock';

export const TOPIC_LINK_SELECTORS = [
  '#topic-list a.title[href*="/t/"]',
  '.topic-list a.title[href*="/t/"]',
  'tr.topic-list-item a.title[href*="/t/"]',
  'a.title.raw-link[href*="/t/"]',
];

export const TOPIC_POST_SELECTOR = '.topic-post, #post_1, .post-stream';
export const TOPIC_ERROR_SELECTOR = '.topic-error, .not-found-topic';
export const TOPIC_ERROR_TEXT_RE = /无法加载该话题|可能是由于连接问题|couldn't load that topic|unable to load/i;

export const SHOW_MORE_SELECTORS = [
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

export const NON_LIST_CONTAINER_SELECTOR = '.global-notice, [id*="global-notice"], .alert-global-notice, #banner, .banner-box, header, nav, footer';

export const CHALLENGE_SELECTORS = [
  '#challenge-running',
  '#challenge-form',
  '#cf-challenge-running',
  '.cf-browser-verification',
  'form[action*="__cf_chl_"]',
];

export const CHALLENGE_TITLE_RE = /just a moment|attention required|checking your browser|请稍候|安全检查/i;
