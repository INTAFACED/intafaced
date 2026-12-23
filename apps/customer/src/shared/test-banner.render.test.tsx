// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BANNER_WORDS, testBanner } from '../../deployment/test-banner.mjs';
import { useBannerOffset } from './banner-offset';
import INDEX from '../../index.html?raw';

function built(env: Record<string, string | undefined>): string {
  return testBanner(env).transformIndexHtml(INDEX);
}

let root: Root | undefined;

async function load(env: Record<string, string | undefined>) {
  vi.resetModules();
  document.documentElement.innerHTML = new DOMParser().parseFromString(built(env), 'text/html').documentElement.innerHTML;
  const { TesterBuild } = await import('../features/public/TesterBuild');
  function Harness() {
    useBannerOffset();
    return <TesterBuild />;
  }
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(<Harness />));
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.documentElement.innerHTML = '';
  document.documentElement.style.removeProperty('--if-banner-offset');
  document.documentElement.style.removeProperty('--app-banner-offset');
  vi.unstubAllGlobals();
});

describe('the non-visual TEST deployment marker (project-state decision PR #4930)', () => {
  // Catches: the beta's test-money build (same marker, same stack) showing testers the local stack's founder vault and
  // terminal commands; isTestBuild alone cannot tell the beta from the stack's own build, and no type or lint sees copy.
  it('keeps the non-visual marker on the beta build with zero visible banner text and no local-stack founder steps', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', []);
    await load({ VITE_MONEY: 'test' });
    const marker = document.getElementById('local-test-stack-banner');
    expect(marker?.hidden).toBe(true);
    expect(marker?.getAttribute('data-money-mode')).toBe('test');
    expect(marker?.textContent).toBe('');
    expect(document.querySelector('[data-testid="tester-build"]')).toBeNull();
    for (const text of ['founders.json', 'local:stack', 'local-test-entry']) expect(document.body.textContent).not.toContain(text);
  });

  it('is absent in a real-money deployment, and the app shows nothing a test build shows', async () => {
    await load({ VITE_MONEY: 'real' });
    expect(document.getElementById('local-test-stack-banner')).toBeNull();
    expect(document.body.textContent).not.toContain(BANNER_WORDS);
    expect(document.querySelector('[data-testid="tester-build"]')).toBeNull();
  });

  it('a real-money build refuses a page that already carries the marker, and any other money value is refused', () => {
    const forged = built({});
    expect(() => testBanner({ VITE_MONEY: 'real' }).transformIndexHtml(forged)).toThrow('a real-money build carries the TEST banner');
    expect(() => built({ VITE_MONEY: 'live' })).toThrow('VITE_MONEY must be blank, "test" or "real", not "live"');
  });
});
