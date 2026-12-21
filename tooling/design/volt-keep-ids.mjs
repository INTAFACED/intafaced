#!/usr/bin/env node
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isEntry } from '../scripts/is-entry.mjs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const ALLOWED = fileURLToPath(new URL('./volt-keep-ids.json', import.meta.url));

const walk = (dir, ok) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) =>
    e.isDirectory()
      ? e.name === 'node_modules' || e.name === 'dist' || e.name.startsWith('.')
        ? []
        : walk(join(dir, e.name), ok)
      : ok(e.name)
        ? [join(dir, e.name)]
        : [],
  );
};

function journeyIds(tests) {
  const out = new Map();
  const add = (key, file) => out.has(key) || out.set(key, file);
  for (const [file, t] of tests) {
    for (const m of t.matchAll(/getByTestId\(\s*(['"])([^'"`$]+)\1/g)) add(`testid ${m[2]}`, file);
    for (const m of t.matchAll(/data-testid=\\?['"]?([A-Za-z0-9_:.-]+)/g)) add(`testid ${m[1]}`, file);
    for (const m of t.matchAll(/data-(cell|col)=\\?['"]?([A-Za-z0-9_:.-]+)/g)) add(`${m[1]} ${m[2]}`, file);
  }
  return out;
}

function holder(texts) {
  const quoted = new Set();
  const prefixes = new Set();
  const attr = { cell: new Set(), col: new Set() };
  const attrPrefix = { cell: new Set(), col: new Set() };
  for (const t of texts) {
    for (const m of t.matchAll(/(['"`])([A-Za-z0-9_:.-]+)\1/g)) quoted.add(m[2]);
    for (const m of t.matchAll(/`([A-Za-z0-9_:.-]{3,})\$\{/g)) prefixes.add(m[1]);
    for (const m of t.matchAll(/['"]?data-(cell|col)['"]?\s*[=:]\s*\{?\s*(['"`])([A-Za-z0-9_:.-]*)(\$\{)?/g))
      if (!m[4]) attr[m[1]].add(m[3]);
      else if (m[3].length >= 3) attrPrefix[m[1]].add(m[3]);
  }
  const starts = (set, v) => [...set].some((p) => v.startsWith(p));
  return (key) => {
    const [kind, value] = [key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1)];
    if (kind === 'testid') return quoted.has(value) || starts(prefixes, value);
    return attr[kind].has(value) || starts(attrPrefix[kind], value);
  };
}

export function readRepo(root = ROOT) {
  const tests = walk(join(root, 'apps/customer/tests/real-app'), (n) => n.endsWith('.mjs')).map((f) => [
    f.slice(root.length),
    readFileSync(f, 'utf8'),
  ]);
  const src = ['apps', 'packages'].flatMap((top) =>
    readdirSync(join(root, top), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) => walk(join(root, top, d.name, 'src'), (n) => /\.(tsx?|jsx?|mjs)$/.test(n) && !/\.(test|spec)\./.test(n))),
  );
  return { tests, texts: src.map((f) => readFileSync(f, 'utf8')) };
}

export function keepIds({ tests, texts }, allowed) {
  const ids = journeyIds(tests);
  const held = holder(texts);
  const unheld = [...ids].filter(([key]) => !held(key));
  const allow = new Set(allowed);
  return {
    used: ids.size,
    unheld: unheld.map(([key]) => key).sort(),
    missing: unheld.filter(([key]) => !allow.has(key)).map(([key, file]) => `${key} (${file})`),
    stale: allowed.filter((key) => !unheld.some(([k]) => k === key)),
  };
}

if (isEntry(import.meta.url)) {
  const allowed = JSON.parse(readFileSync(ALLOWED, 'utf8'));
  const r = keepIds(readRepo(), allowed);
  if (process.argv.includes('--write')) {
    const kept = allowed.filter((k) => r.unheld.includes(k));
    writeFileSync(ALLOWED, `${JSON.stringify(kept, null, 2)}\n`);
    process.stdout.write(`volt-keep-ids.json: ${allowed.length} -> ${kept.length}\n`);
  } else {
    process.stdout.write(
      `${r.used} ids used; ${r.unheld.length} no source holds (${r.missing.length} not allowed)\n${r.missing.join('\n')}\n`,
    );
    if (r.missing.length) process.exitCode = 1;
  }
}
