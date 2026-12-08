import test from 'node:test';
import assert from 'node:assert/strict';

import { compareVersions, fetchLatestRemoteMeta, parseUserscriptMeta } from '../src/updater.js';

test('parseUserscriptMeta extracts @version and @description', () => {
  const meta = parseUserscriptMeta(`
// ==UserScript==
// @name         Linux.do Auto Reader
// @version      2.1.0
// @description  Test description
// ==/UserScript==
console.log('rest');
`);
  assert.deepEqual(meta, { version: '2.1.0', description: 'Test description' });
  assert.equal(parseUserscriptMeta('no header here'), null);
});

test('compareVersions handles semver and pre-release comparisons properly', () => {
  assert.equal(compareVersions('2.0.0', '1.9.2'), 1);
  assert.equal(compareVersions('v2.0.1', '2.0.1'), 0);
  assert.equal(compareVersions('1.9.2', '2.0.0'), -1);
  assert.equal(compareVersions('2.0.10', '2.0.2'), 1);
  assert.equal(compareVersions('2.0.0-rc.1', '2.0.0'), -1);
  assert.equal(compareVersions('2.0.0', '2.0.0-rc.1'), 1);
  assert.equal(compareVersions('2.0.0-alpha.2', '2.0.0-beta.1'), -1);
  assert.equal(compareVersions('2.0.0-rc.2', '2.0.0-rc.10'), -1);
  assert.equal(compareVersions('2.0.0-rc.1', '2.0.0-rc.1'), 0);
});

test('fetchLatestRemoteMeta uses Range header first and skips full download when header suffices', async () => {
  const calls = [];
  const mockFetch = async (_url, opts) => {
    calls.push(opts.headers);
    return {
      ok: true,
      status: 206,
      text: async () => `// ==UserScript==\n// @version 2.5.0\n// ==/UserScript==\n`,
    };
  };

  const meta = await fetchLatestRemoteMeta({ gmRequest: null, fetchFn: mockFetch });
  assert.equal(meta.version, '2.5.0');
  assert.equal(calls.length, 1);
  assert.match(calls[0].Range, /^bytes=0-/);
});

test('fetchLatestRemoteMeta falls back to full fetch if Range snippet lacks metadata', async () => {
  const calls = [];
  const mockFetch = async (_url, opts) => {
    calls.push(opts.headers);
    if (opts.headers && opts.headers.Range) {
      return { ok: true, status: 206, text: async () => '// ==UserScript==\n// truncated' };
    }
    return {
      ok: true,
      status: 200,
      text: async () => '// ==UserScript==\n// @version 2.6.0\n// ==/UserScript==\n',
    };
  };

  const meta = await fetchLatestRemoteMeta({ gmRequest: null, fetchFn: mockFetch });
  assert.equal(meta.version, '2.6.0');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].Range);
  assert.equal(calls[1].Range, undefined);
});
