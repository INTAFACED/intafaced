import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A reference class (`*__ref`) an account sheet styles must be one an account file draws as a
// class: rows that draw their references with the kit's `lt-ref` or `lt-mono` leave such a rule
// matching nothing.
const featureDir = fileURLToPath(new URL('..', import.meta.url));

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesUnder(join(dir, entry.name)) : [join(dir, entry.name)],
  );
}

const files = filesUnder(featureDir);
const drawn = files
  .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
  .map((file) => readFileSync(file, 'utf8'))
  .join('\n');

function drawsClass(name: string): boolean {
  return new RegExp(`className=(?:"|\\{?[\`'"])[^"\`']*\\b${name}\\b`).test(drawn);
}

describe('account reference styles', () => {
  it('style only reference classes a row still draws', () => {
    const dead = files
      .filter((file) => file.endsWith('.css'))
      .flatMap((file) => {
        const sheet = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const refs = new Set([...sheet.matchAll(/\.([a-z][\w-]*__ref)\b/g)].map((m) => m[1]!));
        return [...refs].filter((name) => !drawsClass(name)).map((name) => `${file.slice(featureDir.length)}: .${name}`);
      });
    expect(dead).toEqual([]);
  });
});
