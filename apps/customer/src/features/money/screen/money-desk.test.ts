import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');

describe('Money draws on the desk kit only', () => {
  it('never caps a column of the Assets page, so Movers shows whole when scrolled to (J-portfolio-01 #7)', () => {
    const css = read('./money-desk.css').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/lt-page-(?:grid|col)/);
  });
});
