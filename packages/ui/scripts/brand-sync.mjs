#!/usr/bin/env node
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(UI, 'brand');
const APPS = resolve(UI, '../../apps');

const REQUIRED = ['customer'];

export function targets() {
  const found = readdirSync(APPS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(APPS, e.name, 'public/brand')))
    .map((e) => e.name);
  return [...new Set([...REQUIRED, ...found])].map((app) => join(APPS, app, 'public/brand'));
}

export function sync({ check = false } = {}) {
  const drift = [];
  const write = (path, body) => {
    const now = existsSync(path) ? readFileSync(path) : null;
    if (now && Buffer.compare(now, Buffer.from(body)) === 0) return;
    drift.push(path);
    if (!check) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, body);
    }
  };
  const files = readdirSync(SOURCE).filter((f) => !f.startsWith('.'));
  for (const target of targets()) {
    for (const file of files) write(join(target, file), readFileSync(join(SOURCE, file)));
    for (const extra of existsSync(target) ? readdirSync(target) : []) {
      if (files.includes(extra)) continue;
      drift.push(`${join(target, extra)} (not in the kit)`);
      if (!check) rmSync(join(target, extra));
    }
  }
  return drift;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const drift = sync({ check });
  if (check && drift.length) {
    console.error(
      `brand-sync: these differ from packages/ui/brand (run node packages/ui/scripts/brand-sync.mjs):\n  ${drift.join('\n  ')}`,
    );
    process.exit(1);
  }
  console.log(check ? 'brand-sync: in step' : `brand-sync: wrote ${drift.length} file(s)`);
}
