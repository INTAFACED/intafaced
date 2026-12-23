// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT } from './boot';
import { ASKING, FRONT_MEMORY, frontKeeper, remembersNext } from './front';
import type { Session } from '../features/session/session-restore';

const here = dirname(fileURLToPath(import.meta.url));
const html = document.documentElement;

afterEach(() => {
  vi.useRealTimers();
  html.removeAttribute('data-boot');
  localStorage.clear();
});

describe('the two fronts', () => {
  const open = (path: string, kept: string | null) => {
    history.replaceState(null, '', path);
    localStorage.clear();
    if (kept) localStorage.setItem(FRONT_MEMORY, kept);
    html.setAttribute('data-look', 'lit');
    html.removeAttribute('data-boot');
    html.removeAttribute(ASKING);
    document.body.innerHTML = '<div id="boot-frame"></div><div id="root"></div>';
    new Function(BOOT_SCRIPT)();
    const seen = {
      asking: html.hasAttribute(ASKING),
      look: html.hasAttribute('data-look'),
      frame: document.getElementById('boot-frame') !== null,
    };
    html.removeAttribute('data-look');
    html.removeAttribute(ASKING);
    return seen;
  };

  // Catches: an address opening the unfinished front, or a page that asks the server while the old front's picture stands there.
  it.each([
    ['/home', null, false],
    ['/home?front=next', null, false],
    ['/home', 'else', false],
    ['/home', 'next', true],
    ['/home?front=old', 'next', true],
  ] as const)('%s with %s kept: asks the server first is %s', (path, kept, asking) => {
    expect(open(path, kept)).toEqual({ asking, look: !asking, frame: !asking });
    expect(remembersNext()).toBe(asking);
  });

  it('the old front keeps the newest answer about the person, and a sub-account says nothing about it', () => {
    localStorage.clear();
    let tell = () => {};
    let session: Session | null = null;
    const keeper = frontKeeper({
      getState: () => ({ session, restoring: false, restoreFailed: false, notice: null }),
      subscribe: (listener) => ((tell = listener), () => undefined),
    });
    const hears = (more: Partial<Session>) => {
      session = { accessToken: 'a', expiresAt: '2026-12-23T00:15:00.000Z', userId: 'a', ...more };
      tell();
      return remembersNext();
    };
    void keeper.start();
    expect(remembersNext()).toBe(false);
    expect(hears({ front: 'next' })).toBe(true);
    expect(hears({ subAccountId: 'b' })).toBe(true);
    expect(hears({ userId: 'c' })).toBe(false);
  });
});

describe('index.html and the frame', () => {
  const source = readFileSync(join(here, '../../index.html'), 'utf8');

  it('keeps the no-eval setting ahead of the app module', () => {
    expect(source).toMatch(/<script src="\/assets\/no-eval-v1\.js"><\/script>\s*<script type="module"/);
  });
});
