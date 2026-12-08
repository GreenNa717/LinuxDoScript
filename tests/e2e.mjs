import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT_PATH = path.join(ROOT, 'linuxdo-auto-reader.user.js');
const KEEP_PROFILE = process.env.LDAR_KEEP_PROFILE === '1';

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    ...(process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']),
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error('未找到可用 Chrome/Chromium 可执行文件，可通过 CHROME_PATH 环境变量指定');
}

function createEphemeralCerts(tmpDir) {
  const keyPath = path.join(tmpDir, 'key.pem');
  const certPath = path.join(tmpDir, 'cert.pem');
  const confPath = path.join(tmpDir, 'openssl.cnf');
  fs.writeFileSync(
    confPath,
    `[req]
distinguished_name = req_distinguished_name
x509_extensions = v3_req
prompt = no
[req_distinguished_name]
CN = linux.do
[v3_req]
subjectAltName = @alt_names
[alt_names]
DNS.1 = linux.do
DNS.2 = challenges.cloudflare.com
DNS.3 = evil.test
`,
    'utf8',
  );
  execFileSync(
    'openssl',
    ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '1', '-config', confPath],
    { stdio: 'ignore' },
  );
  return {
    key: fs.readFileSync(keyPath),
    cert: fs.readFileSync(certPath),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cfParentHtml(httpsPort) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>Just a moment...</title>
<script>
  window.__ldTest = {
    trustedClicks: 0,
    untrustedClicks: 0,
    helloSeen: 0,
    checked: false,
    addEventListenerNative: null,
    attachShadowNative: null,
  };
  window.addEventListener('message', function (event) {
    var data = event.data || {};
    if (data.__test === 'trusted-click') {
      window.__ldTest.trustedClicks += 1;
      window.__ldTest.checked = Boolean(data.checked);
    } else if (data.__test === 'untrusted-click') {
      window.__ldTest.untrustedClicks += 1;
    } else if (data.__test === 'frame-env') {
      window.__ldTest.addEventListenerNative = Boolean(data.addEventListenerNative);
      window.__ldTest.attachShadowNative = Boolean(data.attachShadowNative);
    } else if (data.__ldAutoReader === 'challenge-frame-hello') {
      window.__ldTest.helloSeen += 1;
    }
  });
  localStorage.setItem('ld-auto-reader-state', JSON.stringify({
    running: false,
    lastUpdateCheckAt: Date.now(),
    reviewWaitMs: 5000
  }));
</script>
<script src="/userscript.js"></script>
</head>
<body>
<div id="closed-host"></div>
<script>
  (function () {
    var host = document.getElementById('closed-host');
    var shadow = host.attachShadow({ mode: 'closed' });
    var iframe = document.createElement('iframe');
    iframe.src = 'https://challenges.cloudflare.com:${httpsPort}/widget';
    iframe.width = '380';
    iframe.height = '200';
    shadow.appendChild(iframe);

    if (location.search.indexOf('nostart=1') === -1) {
      var tries = 0;
      var timer = setInterval(function () {
        var panelHost = document.getElementById('ld-auto-reader-panel');
        var root = panelHost && (panelHost.shadowRoot || panelHost);
        var button = root && root.querySelector('[data-role="toggle"]');
        if (button) {
          clearInterval(timer);
          button.click();
        } else if (++tries > 60) {
          clearInterval(timer);
        }
      }, 250);
    }
  })();
</script>
</body>
</html>`;
}

function cfFrameHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Verify you are human</title></head>
<body>
<div id="host"></div>
<script src="/userscript.js"></script>
<script>
  try {
    parent.postMessage({
      __test: 'frame-env',
      addEventListenerNative: Function.prototype.toString.call(EventTarget.prototype.addEventListener) === 'function addEventListener() { [native code] }',
      attachShadowNative: Function.prototype.toString.call(Element.prototype.attachShadow) === 'function attachShadow() { [native code] }'
    }, '*');
  } catch (error) {}
  (function () {
    var host = document.getElementById('host');
    var shadow = host.attachShadow({ mode: 'closed' });
    var container = document.createElement('div');
    container.innerHTML = '<input id="cf-challenge" type="checkbox" style="width:22px;height:22px">' +
      '<label for="cf-challenge" style="display:inline-block;margin-left:8px">Verify</label>';
    shadow.appendChild(container);

    var input = shadow.getElementById('cf-challenge');
    input.addEventListener('click', function (event) {
      var trusted = event.isTrusted === true;
      var rect = input.getBoundingClientRect();
      var inRect = event.clientX >= rect.left && event.clientX <= rect.right
        && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!trusted || !inRect) {
        try { event.preventDefault(); } catch {}
        input.checked = false;
        parent.postMessage({ __test: 'untrusted-click' }, '*');
        return;
      }
      input.checked = true;
      parent.postMessage({ __test: 'trusted-click', checked: true }, '*');
    });
  })();
</script>
</body>
</html>`;
}

function evilHtml(httpsPort) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>evil.test</title>
<script>
  window.__ldTest = {
    trustedClicks: 0,
    untrustedClicks: 0,
    helloSeen: 0,
    addEventListenerNative: null,
    attachShadowNative: null,
  };
  window.addEventListener('message', function (event) {
    var data = event.data || {};
    if (data.__ldAutoReader === 'challenge-frame-hello') {
      window.__ldTest.helloSeen += 1;
      try { event.source.postMessage({ __ldAutoReader: 'click-challenge', version: 'forged' }, '*'); } catch {}
    } else if (data.__test === 'frame-env') {
      window.__ldTest.addEventListenerNative = Boolean(data.addEventListenerNative);
      window.__ldTest.attachShadowNative = Boolean(data.attachShadowNative);
    } else if (data.__test === 'trusted-click') {
      window.__ldTest.trustedClicks += 1;
    } else if (data.__test === 'untrusted-click') {
      window.__ldTest.untrustedClicks += 1;
    }
  });
</script>
</head>
<body>
<iframe src="https://challenges.cloudflare.com:${httpsPort}/widget" width="380" height="200"></iframe>
</body>
</html>`;
}

function discourseSpaHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>LINUX DO</title>
<script>
window.__spaClicks = [];
if (!sessionStorage.getItem('__init_done')) {
  sessionStorage.setItem('__init_done', '1');
  sessionStorage.setItem('ld-auto-reader-tab-active', '1');
  localStorage.setItem('ld-auto-reader-visited', JSON.stringify(['100']));
  localStorage.setItem('ld-auto-reader-state', JSON.stringify({
    running: true,
    listMode: 'auto',
    listPathIndex: 0,
    reviewWaitMs: 1000,
    lastUpdateCheckAt: Date.now()
  }));
}
</script>
<script src="/userscript.js"></script>
</head>
<body>
<div class="global-notice">
  <div class="alert alert-info">
    <a href="/guidelines" onclick="window.__spaClicks.push('guidelines');history.pushState({},'','/guidelines');render();return false;">《社区准则》</a>
    <a href="/t/rules/999" onclick="window.__spaClicks.push('global-topic');return false;">《硬控3秒》</a>
  </div>
</div>
<nav>
  <a href="/unseen" onclick="history.pushState({},'','/unseen');render();return false;">未浏览</a>
  <a href="/new" onclick="history.pushState({},'','/new');render();return false;">新帖</a>
  <a href="/unread" onclick="history.pushState({},'','/unread');render();return false;">未读</a>
</nav>
<div id="main-outlet"></div>
<script>
function render() {
  var p = location.pathname;
  var out = document.getElementById('main-outlet');
  if (p === '/unseen') {
    out.innerHTML = '<div id="list-area"><table id="topic-list">' +
      '<tr class="topic-list-item visited"><td><a class="title" href="/t/seen/100">已看帖子</a></td></tr>' +
      '</table><div class="topic-list-bottom"><button onclick="window.__spaClicks.push(\\'dismiss\\')">忽略</button></div></div>';
  } else if (p === '/new') {
    out.innerHTML = '<div id="list-area"><table id="topic-list">' +
      '<tr class="topic-list-item"><td><a class="title" href="/t/fresh-topic/501" onclick="history.pushState({},\\'\\',\\'/t/fresh-topic/501\\');render();return false;">全新未读帖</a></td></tr>' +
      '</table></div>';
  } else if (p.indexOf('/t/fresh-topic/501') === 0) {
    out.innerHTML = '<div class="post-stream"><div id="post_1" class="topic-post" style="height:1200px">正文内容</div></div>';
  } else {
    out.innerHTML = '<div id="list-area"><table id="topic-list"><tr class="topic-list-item visited"><td><a class="title" href="/t/seen/100">已看</a></td></tr></table></div>';
  }
}
window.addEventListener('popstate', render);
render();
</script>
</body>
</html>`;
}

function lockTabHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8"><title>LINUX DO Lock Test</title>
<script src="/userscript.js"></script>
</head>
<body>
<div id="main-outlet"><div id="list-area"><table id="topic-list"><tr class="topic-list-item visited"><td><a class="title" href="/t/seen/100">已看</a></td></tr></table></div></div>
</body>
</html>`;
}

async function waitForDevToolsPort(userDataDir, timeoutMs = 25000) {
  const file = path.join(userDataDir, 'DevToolsActivePort');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      const port = Number(lines[0]);
      if (Number.isInteger(port) && port > 0) return port;
    } catch {}
    await sleep(200);
  }
  throw new Error('未等到 Chrome DevToolsActivePort');
}

function launchChrome(chromeBin, userDataDir, targetUrl) {
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--no-proxy-server',
    '--ignore-certificate-errors',
    '--host-resolver-rules=MAP linux.do 127.0.0.1, MAP challenges.cloudflare.com 127.0.0.1, MAP evil.test 127.0.0.1',
    '--remote-debugging-port=0',
    `--user-data-dir=${userDataDir}`,
    targetUrl,
  ];
  return spawn(chromeBin, args, { stdio: 'ignore', windowsHide: true });
}

function killChrome(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    try { child.kill('SIGKILL'); } catch {}
  }
}

async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket 超时')), 15000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket 失败')); });
  });
  let nextId = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const entry = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) entry.reject(new Error(msg.error.message));
    else entry.resolve(msg.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    }
    return result.result.value;
  };
  return { ws, send, evaluate };
}

async function findPageTarget(port, urlIncludes, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((t) => t.type === 'page' && t.url.includes(urlIncludes) && t.webSocketDebuggerUrl);
      if (page) return page;
    } catch {}
    await sleep(200);
  }
  throw new Error(`未等到 ${urlIncludes} 页面 target`);
}

async function waitForExpr(evaluate, expr, pred, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      last = await evaluate(expr);
      if (pred(last)) return last;
    } catch {}
    await sleep(200);
  }
  throw new Error(`等待超时：${label}（最后值：${JSON.stringify(last)}）`);
}

async function runCfScenario({ chromeBin, httpsPort, name, host = 'linux.do', query = '', expectClicked, expectHello = true, holdMs, requirePanel = true }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `ldar-${name}-`));
  const chrome = launchChrome(chromeBin, userDataDir, `https://${host}:${httpsPort}/${query}`);
  let ws = null;
  try {
    const port = await waitForDevToolsPort(userDataDir);
    const pageTarget = await findPageTarget(port, host);
    const cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);
    ws = cdp.ws;
    const { evaluate } = cdp;

    if (requirePanel) {
      await waitForExpr(
        evaluate,
        '(() => { const h = document.getElementById("ld-auto-reader-panel"); const r = h && (h.shadowRoot || h); return document.readyState === "complete" && Boolean(r && r.querySelector("[data-role=logs]")); })()',
        (v) => v === true,
        20000,
        'Shadow DOM 看板加载',
      );
    } else {
      await waitForExpr(evaluate, 'document.readyState === "complete"', (v) => v === true, 20000, '页面加载');
    }

    if (expectClicked) {
      await waitForExpr(evaluate, 'window.__ldTest', (v) => Boolean(v) && v.trustedClicks > 0, 30000, '触发可信点击');
    } else if (expectHello) {
      await waitForExpr(evaluate, 'window.__ldTest', (v) => Boolean(v) && v.helloSeen > 0, 20000, '框架 hello');
    } else {
      await waitForExpr(evaluate, 'window.__ldTest', (v) => Boolean(v) && v.addEventListenerNative !== null, 20000, '框架环境上报');
    }

    await sleep(holdMs);
    return await evaluate(`(() => {
      const t = window.__ldTest || {};
      const h = document.getElementById("ld-auto-reader-panel");
      const r = h && (h.shadowRoot || h);
      return {
        hasShadowRoot: Boolean(h && h.shadowRoot),
        trustedClicks: t.trustedClicks || 0,
        untrustedClicks: t.untrustedClicks || 0,
        helloSeen: t.helloSeen || 0,
        checked: Boolean(t.checked),
        addEventListenerNative: t.addEventListenerNative,
        attachShadowNative: t.attachShadowNative,
        logs: r && r.querySelector("[data-role=logs]") ? r.querySelector("[data-role=logs]").textContent : "",
      };
    })()`);
  } finally {
    try { if (ws) ws.close(); } catch {}
    killChrome(chrome);
    await sleep(500);
    if (!KEEP_PROFILE) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
    }
  }
}

async function runBrowseFlowScenario({ chromeBin, httpsPort }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldar-browse-'));
  const chrome = launchChrome(chromeBin, userDataDir, `https://linux.do:${httpsPort}/unseen`);
  let ws = null;
  try {
    const port = await waitForDevToolsPort(userDataDir);
    const pageTarget = await findPageTarget(port, 'linux.do');
    const cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);
    ws = cdp.ws;
    const { evaluate } = cdp;

    const result = await waitForExpr(
      evaluate,
      `(() => {
        const st = JSON.parse(localStorage.getItem('ld-auto-reader-state') || '{}');
        const vis = JSON.parse(localStorage.getItem('ld-auto-reader-visited') || '[]');
        return {
          path: location.pathname,
          totalViewed: st.totalViewed || 0,
          visited: vis,
          spaClicks: window.__spaClicks || [],
          hasShadowRoot: Boolean(document.getElementById('ld-auto-reader-panel')?.shadowRoot)
        };
      })()`,
      (v) => v.totalViewed >= 1 && v.visited.includes('501') && !v.path.startsWith('/t/'),
      25000,
      '完整 SPA 轮换 + 阅读 + 返回流程',
    );
    return result;
  } finally {
    try { if (ws) ws.close(); } catch {}
    killChrome(chrome);
    await sleep(500);
    if (!KEEP_PROFILE) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
    }
  }
}

async function runMultiTabLockScenario({ chromeBin, httpsPort }) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldar-multitab-'));
  const chrome = launchChrome(chromeBin, userDataDir, `https://linux.do:${httpsPort}/unseen`);
  let wsA = null;
  let wsB = null;
  try {
    const port = await waitForDevToolsPort(userDataDir);
    const targetA = await findPageTarget(port, 'linux.do');
    const cdpA = await connectCdp(targetA.webSocketDebuggerUrl);
    wsA = cdpA.ws;

    // Wait for Tab A to hold lock and finish at least 1 topic
    await waitForExpr(
      cdpA.evaluate,
      `(() => {
        const st = JSON.parse(localStorage.getItem('ld-auto-reader-state') || '{}');
        const vis = JSON.parse(localStorage.getItem('ld-auto-reader-visited') || '[]');
        return { totalViewed: st.totalViewed || 0, visited: vis, lock: JSON.parse(localStorage.getItem('ld-auto-reader-lock') || 'null') };
      })()`,
      (v) => v.lock !== null && v.totalViewed >= 1 && v.visited.includes('501'),
      25000,
      'Tab A 持锁并完成首篇阅读',
    );

    // Open Tab B in same browser context WITHOUT clicking Start: Tab B must remain passive (not hijacked)
    const created = await cdpA.send('Target.createTarget', { url: `https://linux.do:${httpsPort}/lock-tab` });
    const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const targetB = targets.find((t) => t.id === created.targetId);
    const cdpB = await connectCdp(targetB.webSocketDebuggerUrl);
    wsB = cdpB.ws;

    await waitForExpr(
      cdpB.evaluate,
      'document.getElementById("ld-auto-reader-panel")?.shadowRoot?.querySelector("[data-role=status]")?.textContent || ""',
      (txt) => txt.includes('已暂停'),
      15000,
      '未点击开始的 Tab B 保持暂停不被劫持',
    );

    // Explicitly click Start in Tab B -> Tab B enters standby while Tab A owns the Web Lock
    await cdpB.evaluate('document.getElementById("ld-auto-reader-panel").shadowRoot.querySelector("[data-role=toggle]").click()');
    await waitForExpr(
      cdpB.evaluate,
      'document.getElementById("ld-auto-reader-panel")?.shadowRoot?.querySelector("[data-role=status]")?.textContent || ""',
      (txt) => txt.includes('待命中'),
      15000,
      '主动启动的 Tab B 进入待命状态',
    );

    // Close Tab A cleanly so Web Lock is released
    await cdpB.send('Target.closeTarget', { targetId: targetA.id });

    // Wait for Tab B to take over and preserve Tab A's progress instead of overwriting with 0
    const tabBState = await waitForExpr(
      cdpB.evaluate,
      `(() => {
        const st = JSON.parse(localStorage.getItem('ld-auto-reader-state') || '{}');
        const vis = JSON.parse(localStorage.getItem('ld-auto-reader-visited') || '[]');
        const panel = document.getElementById("ld-auto-reader-panel")?.shadowRoot;
        const status = panel?.querySelector("[data-role=status]")?.textContent || "";
        const uiTotal = Number(panel?.querySelector("[data-role=total-viewed]")?.textContent || "0");
        return { totalViewed: st.totalViewed || 0, uiTotal, visited: vis, status };
      })()`,
      (v) => !v.status.includes('待命中') && v.totalViewed >= 1 && v.uiTotal >= 1 && v.visited.includes('501'),
      25000,
      'Tab B 接管并继承 Tab A 进度',
    );
    return tabBState;
  } finally {
    try { if (wsA) wsA.close(); } catch {}
    try { if (wsB) wsB.close(); } catch {}
    killChrome(chrome);
    await sleep(500);
    if (!KEEP_PROFILE) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3 }); } catch {}
    }
  }
}

async function main() {
  const chromeBin = findChromeBinary();
  const userscript = fs.readFileSync(SCRIPT_PATH, 'utf8');
  const certDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ldar-certs-'));
  let server = null;

  try {
    const { key, cert } = createEphemeralCerts(certDir);
    let httpsPort = 0;

    server = https.createServer({ key, cert }, (req, res) => {
      const host = String(req.headers.host || '').split(':')[0];
      const pathname = new URL(req.url, 'http://local').pathname;
      if (pathname === '/userscript.js') {
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(userscript);
        return;
      }
      if (pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (host === 'evil.test') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(evilHtml(httpsPort));
        return;
      }
      if (host === 'challenges.cloudflare.com') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(cfFrameHtml());
        return;
      }
      if (host === 'linux.do' && pathname === '/lock-tab') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(lockTabHtml());
        return;
      }
      if (host === 'linux.do' && ['/unseen', '/new', '/unread', '/latest'].some((p) => pathname.startsWith(p)) || pathname.startsWith('/t/')) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(discourseSpaHtml());
        return;
      }
      if (host === 'linux.do') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(cfParentHtml(httpsPort));
        return;
      }
      res.writeHead(404);
      res.end('not found');
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    httpsPort = server.address().port;
    console.log(`[e2e] HTTPS test server listening on :${httpsPort}`);

    const failures = [];

    const positive = await runCfScenario({ chromeBin, httpsPort, name: 'positive', expectClicked: true, holdMs: 1200 });
    if (!(positive.hasShadowRoot && positive.trustedClicks > 0 && positive.untrustedClicks === 0 && positive.checked && positive.addEventListenerNative && positive.attachShadowNative)) {
      failures.push(`positive failed: ${JSON.stringify(positive)}`);
    }
    console.log('[e2e:positive]', JSON.stringify(positive));

    const negative = await runCfScenario({ chromeBin, httpsPort, name: 'negative', query: '?nostart=1', expectClicked: false, holdMs: 3000 });
    if (!(negative.helloSeen > 0 && negative.trustedClicks === 0 && negative.untrustedClicks === 0)) {
      failures.push(`negative failed: ${JSON.stringify(negative)}`);
    }
    console.log('[e2e:negative]', JSON.stringify(negative));

    const wrongOrigin = await runCfScenario({ chromeBin, httpsPort, name: 'wrong-origin', host: 'evil.test', expectClicked: false, expectHello: false, holdMs: 2500, requirePanel: false });
    if (!(wrongOrigin.helloSeen === 0 && wrongOrigin.addEventListenerNative === true && wrongOrigin.attachShadowNative === true && wrongOrigin.trustedClicks === 0)) {
      failures.push(`wrong-origin failed: ${JSON.stringify(wrongOrigin)}`);
    }
    console.log('[e2e:wrong-origin]', JSON.stringify(wrongOrigin));

    const browse = await runBrowseFlowScenario({ chromeBin, httpsPort });
    if (!(browse.hasShadowRoot && browse.totalViewed >= 1 && browse.visited.includes('501') && browse.spaClicks.length === 0)) {
      failures.push(`browse-flow failed: ${JSON.stringify(browse)}`);
    }
    console.log('[e2e:browse-flow]', JSON.stringify(browse));

    const multiTab = await runMultiTabLockScenario({ chromeBin, httpsPort });
    if (!(multiTab.totalViewed >= 1 && multiTab.uiTotal >= 1 && multiTab.visited.includes('501'))) {
      failures.push(`multi-tab failed: ${JSON.stringify(multiTab)}`);
    }
    console.log('[e2e:multi-tab]', JSON.stringify(multiTab));

    if (failures.length > 0) {
      throw new Error(failures.join('\n'));
    }
    console.log('[PASS] All 5 E2E scenarios passed!');
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    try { fs.rmSync(certDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('[FAIL]', err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
