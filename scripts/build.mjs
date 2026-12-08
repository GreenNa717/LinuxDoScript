import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const ENTRY_FILE = path.join(SRC_DIR, 'main.js');
const OUT_FILE = path.join(ROOT, 'linuxdo-auto-reader.user.js');

function normalizeLf(text) {
  return String(text || '').replace(/\r\n/g, '\n');
}

function collectModules(entryPath) {
  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  function visit(absPath) {
    const normalized = path.resolve(absPath);
    if (visited.has(normalized)) return;
    if (visiting.has(normalized)) {
      throw new Error(`Circular dependency detected at ${normalized}`);
    }
    visiting.add(normalized);

    const source = normalizeLf(fs.readFileSync(normalized, 'utf8'));
    const importRe = /^import\s+[\s\S]*?from\s+['"]([^'"]+)['"];?\s*$/gm;
    let match;
    while ((match = importRe.exec(source))) {
      const spec = match[1];
      if (!spec.startsWith('./') && !spec.startsWith('../')) {
        throw new Error(`Unsupported external import "${spec}" in ${normalized}`);
      }
      const depPath = path.resolve(path.dirname(normalized), spec);
      visit(depPath);
    }

    visiting.delete(normalized);
    visited.add(normalized);
    ordered.push({ absPath: normalized, source });
  }

  visit(entryPath);
  return ordered;
}

function parseImportSpecifiers(rawSpec) {
  const inner = rawSpec.trim().replace(/^\{/, '').replace(/\}$/, '').trim();
  if (!inner) return '';
  return inner
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const asMatch = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      return asMatch ? `${asMatch[1]}: ${asMatch[2]}` : part;
    })
    .join(', ');
}

function transformModule({ absPath, source }) {
  const modId = './' + path.relative(SRC_DIR, absPath).replace(/\\/g, '/');
  const exported = new Set();

  let body = source.replace(
    /^import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"];?\s*$/gm,
    (_, specs, specPath) => {
      const resolved = './' + path.relative(SRC_DIR, path.resolve(path.dirname(absPath), specPath)).replace(/\\/g, '/');
      const destructured = parseImportSpecifiers(specs);
      return `const { ${destructured} } = __require('${resolved}');`;
    },
  );

  body = body.replace(/^export\s+(const|let|async\s+function|function|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    exported.add(name);
    return `${kind} ${name}`;
  });

  body = body.replace(/^export\s*\{([^}]+)\};?\s*$/gm, (_, list) => {
    for (const part of list.split(',').map((s) => s.trim()).filter(Boolean)) {
      const asMatch = part.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (asMatch) {
        exported.add(`${asMatch[2]}: ${asMatch[1]}`);
      } else {
        exported.add(part);
      }
    }
    return '';
  });

  if (/^export\s+/m.test(body)) {
    throw new Error(`Unsupported export syntax remaining in ${modId}`);
  }
  if (/^import\s+/m.test(body)) {
    throw new Error(`Unsupported import syntax remaining in ${modId}`);
  }

  return {
    modId,
    code: body.trim(),
    exportsList: [...exported],
  };
}

function indent(text, spaces) {
  const pad = ' '.repeat(spaces);
  return text
    .split('\n')
    .map((line) => (line.length > 0 ? pad + line : ''))
    .join('\n');
}

function renderUserscriptHeader(version) {
  return `// ==UserScript==
// @name         Linux.do Auto Reader
// @namespace    https://linux.do/
// @version      ${version}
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
}

export async function buildBundle() {
  const { VERSION } = await import(pathToFileURL(path.join(SRC_DIR, 'meta.js')).href);
  const modules = collectModules(ENTRY_FILE).map(transformModule);
  const entryMod = modules[modules.length - 1];
  const libMods = modules.slice(0, -1);

  const chunks = [
    renderUserscriptHeader(VERSION),
    '',
    '(function () {',
    "  'use strict';",
    '',
    '  const __factories = Object.create(null);',
    '  const __cache = Object.create(null);',
    '  function __require(id) {',
    '    if (Object.prototype.hasOwnProperty.call(__cache, id)) return __cache[id];',
    '    if (!Object.prototype.hasOwnProperty.call(__factories, id)) {',
    '      throw new Error(`Unknown module: ${id}`);',
    '    }',
    '    return (__cache[id] = __factories[id]());',
    '  }',
  ];

  for (const mod of libMods) {
    chunks.push('');
    chunks.push(`  // === module: ${mod.modId} ===`);
    chunks.push(`  __factories['${mod.modId}'] = function () {`);
    chunks.push(indent(mod.code, 4));
    chunks.push(`    return { ${mod.exportsList.join(', ')} };`);
    chunks.push('  };');
  }

  chunks.push('');
  chunks.push(`  // === entry: ${entryMod.modId} ===`);
  chunks.push(indent(entryMod.code, 2));
  chunks.push('})();');
  chunks.push('');

  return chunks.join('\n');
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isCli) {
  const checkOnly = process.argv.includes('--check');
  const bundled = await buildBundle();

  if (checkOnly) {
    if (!fs.existsSync(OUT_FILE)) {
      console.error(`Missing built bundle: ${OUT_FILE}`);
      process.exit(1);
    }
    const existing = normalizeLf(fs.readFileSync(OUT_FILE, 'utf8'));
    if (existing !== bundled) {
      console.error('linuxdo-auto-reader.user.js is out of date. Run `npm run build`.');
      process.exit(1);
    }
    execFileSync(process.execPath, ['--check', OUT_FILE], { stdio: 'inherit' });
    console.log('Build check passed (up-to-date and syntax valid).');
  } else {
    fs.writeFileSync(OUT_FILE, bundled, 'utf8');
    execFileSync(process.execPath, ['--check', OUT_FILE], { stdio: 'inherit' });
    console.log(`Built ${path.basename(OUT_FILE)} (${Buffer.byteLength(bundled, 'utf8')} bytes).`);
  }
}
