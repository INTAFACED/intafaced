// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT, homeBoot } from './boot';
import { chosenFront, dropFrontFromAddress, FRONT_KEY } from './front';
import { savePreferences } from '../shared/preferences';
import { keepProductOnRoot } from '../shared/product';

const here = dirname(fileURLToPath(import.meta.url));
const html = document.documentElement;
const VIEW_KEY = 'intafaced.customer.view.v1';

function boot(path: string, view?: object) {
  history.replaceState(null, '', path);
  localStorage.clear();
  if (view) localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  html.removeAttribute('data-boot');
  document.body.innerHTML = '<div id="boot-frame"></div><div id="root"></div>';
  new Function(BOOT_SCRIPT)();
  return document.getElementById('root')!;
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.useRealTimers();
  html.removeAttribute('data-boot');
  localStorage.clear();
});

describe('the boot script', () => {
  // Catches: the boot frame drawn in another product's sizes than the app that replaces it, so every key moves as the app
  // arrives: the script and the app each ask the window, in two files no type ties together.
  it.each([390, 1023, 1024, 1440])('marks the product the app itself marks, %i wide', (width) => {
    vi.stubGlobal('matchMedia', (query: string) =>
      Object.assign(new EventTarget(), { matches: width >= Number(/min-width: (\d+)px/.exec(query)?.[1]) }),
    );
    try {
      boot('/home');
      const drawn = html.getAttribute('data-product');
      keepProductOnRoot()();
      expect(drawn).toBe(width >= 1024 ? 'desktop' : 'phone');
      expect(html.getAttribute('data-product')).toBe(drawn);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('marks Home on its paths, and nothing else', () => {
    for (const path of ['/', '/home', '/home/']) {
      boot(path);
      expect(html.getAttribute('data-boot'), path).toBe('home');
    }
    for (const path of ['/trade', '/money', '/homes', '/home/x']) {
      boot(path);
      expect(html.hasAttribute('data-boot'), path).toBe(false);
    }
  });

  it('marks the one Home on a device that once kept the old Pro layout, or keeps a broken preference', () => {
    boot('/home', { layoutMode: 'pro' });
    expect(html.getAttribute('data-boot')).toBe('home');
    html.removeAttribute('data-boot');
    history.replaceState(null, '', '/home');
    localStorage.setItem(VIEW_KEY, '{not json');
    new Function(BOOT_SCRIPT)();
    expect(html.getAttribute('data-boot')).toBe('home');
  });

  it("keeps the frame through the shell and its loading state, and drops it when Home's root is in #root", async () => {
    const root = boot('/home');
    root.innerHTML =
      '<header class="tb">intafaced</header><main><div class="legacy-room"><div class="page"><div class="loading" role="status"><span></span>Opening room…</div></div></div></main>';
    await flush();
    expect(html.getAttribute('data-boot')).toBe('home');
    root.querySelector('main')!.innerHTML = '<div data-testid="if-home" class="if-home"></div>';
    await flush();
    expect(html.hasAttribute('data-boot')).toBe(false);
  });

  it('drops the frame for content that is not Home once no loading state is left', async () => {
    const root = boot('/');
    root.innerHTML = '<header class="tb">intafaced</header><main><div class="loading">Loading…</div></main>';
    await flush();
    expect(html.getAttribute('data-boot')).toBe('home');
    root.querySelector('main')!.innerHTML = '<div class="legacy-room"><h1>Your money, trading and payments</h1></div>';
    await flush();
    expect(html.hasAttribute('data-boot')).toBe(false);
  });

  it('drops the frame when a script fails to load, on an uncaught error, and after its time cap', async () => {
    boot('/home');
    const script = document.createElement('script');
    document.head.append(script);
    script.dispatchEvent(new Event('error'));
    expect(html.hasAttribute('data-boot')).toBe(false);
    boot('/home');
    window.dispatchEvent(new Event('error'));
    expect(html.hasAttribute('data-boot')).toBe(false);
    vi.useFakeTimers();
    boot('/home');
    vi.advanceTimersByTime(7999);
    expect(html.getAttribute('data-boot')).toBe('home');
    vi.advanceTimersByTime(1);
    expect(html.hasAttribute('data-boot')).toBe(false);
  });

  it('takes the frame out of the page once it is done, and at once where it never shows (#13567)', async () => {
    const frame = () => document.getElementById('boot-frame');
    for (const path of ['/trade', '/money']) {
      boot(path);
      expect(frame(), path).toBeNull();
    }
    boot('/home', { layoutMode: 'pro' });
    expect(frame()).not.toBeNull();
    const root = boot('/home');
    expect(frame()).not.toBeNull();
    root.innerHTML = '<div data-testid="if-home"></div>';
    await flush();
    expect(frame()).toBeNull();
    boot('/home');
    window.dispatchEvent(new Event('error'));
    expect(frame()).toBeNull();
  });

  it('notices a text-only change inside #root', async () => {
    const root = boot('/');
    root.innerHTML = '<div></div>';
    await flush();
    expect(html.getAttribute('data-boot')).toBe('home');
    root.firstElementChild!.append(document.createTextNode(''));
    await flush();
    expect(html.getAttribute('data-boot')).toBe('home');
    root.firstElementChild!.lastChild!.textContent = 'Sign in';
    await flush();
    expect(html.hasAttribute('data-boot')).toBe(false);
  });

  it('marks Home and keeps the frame whatever choices the app saved on the device', () => {
    boot('/home');
    html.removeAttribute('data-boot');
    savePreferences({ hideBalances: true, displayCurrency: 'EUR' });
    expect(JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}')).toMatchObject({ hideBalances: true, displayCurrency: 'EUR' });
    new Function(BOOT_SCRIPT)();
    expect(html.getAttribute('data-boot')).toBe('home');
    expect(document.getElementById('boot-frame')).not.toBeNull();
  });

  it('sets no look: Volt is on the root from index.html, whatever the query says', () => {
    for (const path of ['/home', '/trade', '/home?look=off', '/home?look=off&direction=x']) {
      boot(path);
      expect(html.hasAttribute('data-look'), path).toBe(false);
      expect(html.hasAttribute('data-direction'), path).toBe(false);
    }
  });
});

describe('the two fronts', () => {
  const open = (path: string, kept: string | null) => {
    history.replaceState(null, '', path);
    localStorage.clear();
    if (kept) localStorage.setItem(FRONT_KEY, kept);
    html.setAttribute('data-look', 'lit');
    html.removeAttribute('data-boot');
    document.body.innerHTML = '<div id="boot-frame"></div><div id="root"></div>';
    new Function(BOOT_SCRIPT)();
    const seen = { look: html.hasAttribute('data-look'), frame: document.getElementById('boot-frame') !== null };
    html.removeAttribute('data-look');
    return seen;
  };

  // Catches: the head script and the app choosing differently, so that one front starts in the other's styles or Home's
  // old picture stays over the new front. The head script is a string, so no type ties the two together.
  it.each([
    ['/home', null, 'old'],
    ['/home?front=next', null, 'next'],
    ['/home?front=old', null, 'old'],
    ['/home', 'next', 'next'],
    ['/home?front=old', 'next', 'old'],
    ['/home?front=next&x=1', 'next', 'next'],
    ['/home?front=else', 'next', 'old'],
    ['/home', 'else', 'old'],
  ] as const)('%s with %s kept opens the %s front, in the head script and in the app', (path, kept, front) => {
    expect(open(path, kept)).toEqual({ look: front === 'old', frame: front === 'old' });
    expect(chosenFront()).toBe(front);
  });

  it('keeps the choice in this browser, and takes only the switch out of the address', () => {
    open('/trade/futures?front=next&symbol=BTC#book', null);
    chosenFront();
    dropFrontFromAddress();
    expect(location.pathname + location.search + location.hash).toBe('/trade/futures?symbol=BTC#book');
    expect(chosenFront()).toBe('next');
    open('/home?front=old', 'next');
    chosenFront();
    dropFrontFromAddress();
    expect(chosenFront()).toBe('old');
  });
});

describe('index.html and the frame', () => {
  const source = readFileSync(join(here, '../../index.html'), 'utf8');

  it('shows the frame and hides #root only while the page is marked', () => {
    expect(source).toMatch(/#boot-frame,\s*html\[data-boot='home'\] #root \{\s*display: none;/);
    expect(source).toMatch(/html\[data-boot='home'\] #boot-frame \{\s*display: block;/);
  });

  it('keeps the no-eval setting ahead of the app module', () => {
    expect(source).toMatch(/<script src="\/assets\/no-eval-v1\.js"><\/script>\s*<script type="module"/);
  });
});

describe('the build plugin', () => {
  it('publishes the script under /assets/ with a content hash and loads it after the title', () => {
    const emitted: Array<{ fileName: string; source: string }> = [];
    const bundle: Record<string, { type: 'asset'; source: string }> = {
      'index.html': {
        type: 'asset',
        source: '<head><title>Intafaced</title><script type="module" src="/assets/index.js"></script></head>',
      },
    };
    const plugin = homeBoot();
    (plugin.configResolved as (config: { base: string }) => void)({ base: '/' });
    (plugin.generateBundle as (this: unknown, options: unknown, bundle: unknown) => void).call(
      {
        emitFile: (file: { fileName: string; source: string }) => emitted.push(file),
        error: (message: string) => {
          throw new Error(message);
        },
      },
      {},
      bundle,
    );
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.fileName).toMatch(/^assets\/boot-[0-9a-f]{10}\.js$/);
    expect(emitted[0]!.source).toBe(BOOT_SCRIPT);
    expect(bundle['index.html']!.source).toMatch(
      new RegExp(`</title>\\n    <script src="/${emitted[0]!.fileName}"></script><script type="module"`),
    );
  });
});
