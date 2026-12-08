import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');

function walkJsFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkJsFiles(full));
    } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
      files.push(full);
    }
  }
  return files;
}

for (const file of [
  ...walkJsFiles(path.join(ROOT, 'src')),
  ...walkJsFiles(path.join(ROOT, 'scripts')),
  ...walkJsFiles(path.join(ROOT, 'tests')),
]) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build.mjs'), '--check'], { stdio: 'inherit' });
console.log('All syntax and bundle checks passed.');
