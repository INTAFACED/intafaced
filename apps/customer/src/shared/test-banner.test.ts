// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { BANNER_WORDS, testBanner } from '../../deployment/test-banner.mjs';
import INDEX from '../../index.html?raw';

function built(env: Record<string, string | undefined>): string {
  return testBanner(env).transformIndexHtml(INDEX);
}
const page = (env: Record<string, string | undefined>) => new DOMParser().parseFromString(built(env), 'text/html');

describe('the non-visual TEST deployment marker (project-state decision PR #4930)', () => {
  it('keeps the non-visual marker on the beta build with zero visible banner text', () => {
    const marker = page({ VITE_MONEY: 'test' }).getElementById('local-test-stack-banner');
    expect(marker?.hidden).toBe(true);
    expect(marker?.getAttribute('data-money-mode')).toBe('test');
    expect(marker?.textContent).toBe('');
  });

  it('is absent in a real-money deployment, and the page says nothing of test money', () => {
    const real = page({ VITE_MONEY: 'real' });
    expect(real.getElementById('local-test-stack-banner')).toBeNull();
    expect(real.documentElement.innerHTML).not.toContain(BANNER_WORDS);
  });

  it('a real-money build refuses a page that already carries the marker, and any other money value is refused', () => {
    const forged = built({});
    expect(() => testBanner({ VITE_MONEY: 'real' }).transformIndexHtml(forged)).toThrow('a real-money build carries the TEST banner');
    expect(() => built({ VITE_MONEY: 'live' })).toThrow('VITE_MONEY must be blank, "test" or "real", not "live"');
  });
});
