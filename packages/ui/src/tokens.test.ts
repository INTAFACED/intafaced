import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CSS_VARS } from './tokens.js';
import { directionOf } from './primitives.js';

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

const canonicalRgbaNumber = (raw: string) => {
  const n = Number(raw.trim());
  return Number.isFinite(n) ? String(n) : raw.trim();
};

const normalise = (v: string) =>
  v
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/rgba?\(([^)]+)\)/g, (match, inner: string) => {
      const fn = match.slice(0, match.indexOf('('));
      return `${fn}(${inner.split(',').map(canonicalRgbaNumber).join(', ')})`;
    });


describe('tokens.ts and tokens.css cannot drift', () => {
  it.each(Object.entries(CSS_VARS))('emits %s with the value from tokens.ts', (name, value) => {
    const declaration = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css);
    expect(declaration, `${name} is missing from tokens.css`).not.toBeNull();
    expect(normalise(declaration![1]!)).toBe(normalise(value));
  });


});

describe('primitives', () => {
  it('reads direction from a signed change', () => {
    expect(directionOf(1.5)).toBe('up');
    expect(directionOf('-0.2')).toBe('down');
    expect(directionOf(0)).toBe('flat');
    expect(directionOf('not a number')).toBe('flat');
    expect(directionOf('0.' + '0'.repeat(30) + '1')).toBe('up');
    expect(directionOf('-0.00')).toBe('flat');
    expect(directionOf('\u22121.25')).toBe('down');
    expect(directionOf('+3')).toBe('up');
    expect(directionOf('.')).toBe('flat');
    expect(directionOf('1e5')).toBe('flat');
    expect(directionOf('+2.3%')).toBe('up');
  });
});

