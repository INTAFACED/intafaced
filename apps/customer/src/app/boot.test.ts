// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT, bootScript, frontChunks, homeBoot } from './boot';
import { ASKING, FRONT_MEMORY, frontKeeper, remembersNext } from './front';
import type { Session } from '../features/session/session-restore';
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

  it('shows the frame and hides #root only while the page is marked', () => {
    expect(source).toMatch(/#boot-frame,\s*html\[data-boot='home'\] #root \{\s*display: none;/);
    expect(source).toMatch(/html\[data-boot='home'\] #boot-frame \{\s*display: block;/);
  });

  it('keeps the no-eval setting ahead of the app module', () => {
    expect(source).toMatch(/<script src="\/assets\/no-eval-v1\.js"><\/script>\s*<script type="module"/);
  });
});

describe('the build plugin', () => {
  const build = (head: string) => {
    const emitted: Array<{ fileName: string; source: string }> = [];
    const chunk = (fileName: string, moduleIds: string[], sheets: string[]) => ({
      type: 'chunk',
      fileName,
      moduleIds,
      imports: [] as string[],
      viteMetadata: { importedCss: new Set(sheets) },
    });
    const bundle = {
      'index.html': { type: 'asset', source: `<head><title>Intafaced</title>${head}</head>` },
      'assets/old.js': chunk('assets/old.js', ['/a/src/app/old-front.tsx'], ['assets/old.css']),
      'assets/next.js': chunk('assets/next.js', ['/a/src/next/boot.tsx'], ['assets/next.css']),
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
    return { emitted, page: bundle['index.html'].source };
  };

  it('publishes the script under /assets/ with a content hash and loads it after the title', () => {
    const { emitted, page } = build('<script type="module" src="/assets/index.js"></script>');
    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.fileName).toMatch(/^assets\/boot-[0-9a-f]{10}\.js$/);
    expect(emitted[0]!.source).toBe(bootScript(['/assets/old.css']));
    expect(page).toMatch(new RegExp(`</title>\\n    <script src="/${emitted[0]!.fileName}"></script>\\n    <link rel="modulepreload"`));
  });

  // Catches: the page naming a file of the unfinished front, so that every browser fetches it; or loading the old sheet
  // itself, so that the new front opens with old styles.
  it('names no file of the new front, and refuses a page that loads the old sheet itself', () => {
    const { emitted, page } = build('');
    expect(page + emitted[0]!.source).not.toContain('next.');
    expect(() => build('<link rel="stylesheet" href="/assets/old.css">')).toThrow(/old styles/);
  });
});

// Catches: the new front fetches something later (the wallet we made for a person), that file shares a part with the old
// front's start, and loading it draws the old front over the new one.
it('keeps what the new front fetches later out of the file that starts the old front', () => {
  const graph: Record<string, { now?: string[]; later?: string[] }> = {
    '/src/main.tsx': { later: ['/src/app/old-front.tsx', '/src/app/next-door.ts'] },
    '/src/app/old-front.tsx': { now: ['/src/old-screen.tsx', '/src/wallet-part.ts'] },
    '/src/app/next-door.ts': { later: ['/src/next/boot.tsx'] },
    '/src/next/boot.tsx': { later: ['/src/made-wallet.ts'] },
    '/src/made-wallet.ts': { now: ['/src/wallet-part.ts'] },
    '/src/old-screen.tsx': {},
    '/src/wallet-part.ts': {},
  };
  const leadsTo = (id: string, how: 'now' | 'later') => Object.keys(graph).filter((from) => graph[from]![how]?.includes(id));
  const getModuleInfo = (id: string) => ({
    importedIds: graph[id]!.now ?? [],
    dynamicallyImportedIds: graph[id]!.later ?? [],
    importers: leadsTo(id, 'now'),
    dynamicImporters: leadsTo(id, 'later'),
  });
  const [shared, old] = frontChunks().map(
    ({ name }) =>
      (id: string) =>
        (name as (...asked: unknown[]) => unknown)(id, { getModuleInfo }),
  );
  expect(shared!('/src/wallet-part.ts')).toBe('both-fronts');
  expect(old!('/src/wallet-part.ts')).toBeNull();
  expect(old!('/src/old-screen.tsx')).toBe('entry-core');
});
