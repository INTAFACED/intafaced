// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

// Paths from the package root, where vitest runs. Server rendering has no browser store; read the stored preferences once.
vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

describe("the everyday screens' shared parts are the desk's kit parts (#13344)", () => {
  it("the shared sheet takes its look from the kit's roles: no old name, raw colour, pixel size or own font", () => {
    const css = readFileSync('src/shared/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const outsideQueries = css.replace(/@media[^{]*\{/g, '{');
    expect(css).not.toMatch(/--(?:color-|font-sans\b|text-1[458]\b|spacing-)/);
    expect(css).not.toMatch(/--if-(?!space-|dur-|ease)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
    expect(css).not.toMatch(/@font-face|\bInter\b/);
    expect(outsideQueries.match(/(?<![\w.])\d*\.?\d+px\b/g)?.filter((px) => !['1px', '2px'].includes(px)) ?? []).toEqual([]);
    expect(css).not.toMatch(/\.button\b|\.empty-state\b|\.dialog\b/);
  });
});
