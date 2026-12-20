import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function stripNoise(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
    } else if (c === "'" || c === '"') {
      i += 1;
      while (i < source.length && source[i] !== c) i += source[i] === '\\' ? 2 : 1;
      i += 1;
      out += '""';
    } else if (c === '`') {
      i += 1;
      let depth = 0;
      while (i < source.length && (source[i] !== '`' || depth > 0)) {
        if (source[i] === '$' && source[i + 1] === '{') {
          depth += 1;
          i += 2;
          continue;
        }
        if (source[i] === '}' && depth > 0) depth -= 1;
        i += source[i] === '\\' ? 2 : 1;
      }
      i += 1;
      out += '""';
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

const FORBIDDEN: Array<[name: string, pattern: RegExp]> = [
  ['parseFloat(', /\bparseFloat\s*\(/],
  ['Number(', /\bNumber\s*\(/],
  ['.toFixed(', /\.toFixed\s*\(/],
  ['unary +value', /[=(,:?]\s*\+\s*[A-Za-z_$]/],
];

function findFloatViolations(source: string): string[] {
  const clean = stripNoise(source);
  return FORBIDDEN.filter(([, pattern]) => pattern.test(clean)).map(([name]) => name);
}

describe('no float in the desk', () => {
  it('no desk source file converts a money value to a float', () => {
    const here = new URL('.', import.meta.url).pathname;
    const files = readdirSync(here).filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files
      .map((name) => [name, findFloatViolations(readFileSync(join(here, name), 'utf8'))] as const)
      .filter(([, hits]) => hits.length > 0);
    expect(offenders).toEqual([]);
  });
});
