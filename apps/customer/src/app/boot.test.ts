// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT, VIEW_KEY, deskFiles, deskPreloadScript, homeBoot } from './boot';
import { savePreferences } from '../shared/preferences';

const here = dirname(fileURLToPath(import.meta.url));
const html = document.documentElement;

/** Runs the boot script as the browser would, on a page with an empty #root. */
function boot(path: string, view?: object) {
  history.replaceState(null, '', path);
  localStorage.clear();
  if (view) localStorage.setItem(VIEW_KEY, JSON.stringify(view));
  html.removeAttribute('data-boot');
  document.body.innerHTML = '<div id="boot-frame"></div><div id="root"></div>';
  new Function(BOOT_SCRIPT)();
  return document.getElementById('root')!;
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.useRealTimers();
  html.removeAttribute('data-boot');
  localStorage.clear();
});

describe('the boot script', () => {
  it('marks Simple Home on its paths, and nothing else', () => {
    for (const path of ['/', '/home', '/home/']) {
      boot(path);
      expect(html.getAttribute('data-boot'), path).toBe('home');
    }
    for (const path of ['/trade', '/money', '/homes', '/home/x']) {
      boot(path);
      expect(html.hasAttribute('data-boot'), path).toBe(false);
    }
  });

  it('leaves Pro Home unmarked, and reads a broken preference as Simple', () => {
    boot('/home', { layoutMode: 'pro' });
    expect(html.hasAttribute('data-boot')).toBe(false);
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
    expect(frame()).toBeNull();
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

  it('reads the key the app keeps its layout preference under: a Pro choice the app saved leaves Home unmarked', () => {
    history.replaceState(null, '', '/home');
    localStorage.clear();
    savePreferences({ layoutMode: 'pro' });
    expect(JSON.parse(localStorage.getItem(VIEW_KEY) ?? '{}')).toMatchObject({ layoutMode: 'pro' });
    html.removeAttribute('data-boot');
    new Function(BOOT_SCRIPT)();
    expect(html.hasAttribute('data-boot')).toBe(false);
    savePreferences({ layoutMode: 'simple' });
    new Function(BOOT_SCRIPT)();
    expect(html.getAttribute('data-boot')).toBe('home');
  });

  it('sets no look: Volt is on the root from index.html, whatever the query says', () => {
    for (const path of ['/home', '/trade', '/home?look=off', '/home?look=off&direction=x']) {
      boot(path);
      expect(html.hasAttribute('data-look'), path).toBe(false);
      expect(html.hasAttribute('data-direction'), path).toBe(false);
    }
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
  it("names the desk screen's own files, less the entry's, and asks for them at low priority only on the desk's addresses", () => {
    const chunk = (fileName: string, more: Record<string, unknown> = {}) => ({ type: 'chunk', fileName, imports: [], ...more });
    const bundle = {
      'index.js': chunk('assets/index.js', { isEntry: true, imports: ['assets/react.js'] }),
      'react.js': chunk('assets/react.js'),
      'futures.js': chunk('assets/futures.js', {
        facadeModuleId: '/repo/apps/customer/src/features/trade/screen/futures/index.tsx',
        imports: ['assets/react.js', 'assets/DeskShell.js'],
        viteMetadata: { importedCss: new Set(['assets/futures.css']) },
      }),
      'DeskShell.js': chunk('assets/DeskShell.js', {
        imports: ['assets/react.js'],
        viteMetadata: { importedCss: new Set(['assets/DeskShell.css']) },
      }),
      'home.js': chunk('assets/home.js', { facadeModuleId: '/repo/apps/customer/src/features/home/screen/index.tsx' }),
    };
    const files = deskFiles(bundle);
    expect(files).toEqual(['assets/futures.js', 'assets/DeskShell.js', 'assets/futures.css', 'assets/DeskShell.css']);
    expect(deskFiles({ 'index.js': bundle['index.js'] })).toEqual([]);
    expect(deskPreloadScript('/', [])).toBe('');

    const preloaded = (pathname: string) => {
      document.head.innerHTML = '';
      window.history.replaceState(null, '', pathname);
      new Function(deskPreloadScript('/', files))();
      return [...document.head.querySelectorAll('link')].map(
        (l) => `${l.rel} ${l.getAttribute('href')} ${l.getAttribute('fetchpriority')}`,
      );
    };
    expect(preloaded('/trade/futures')).toEqual([
      'modulepreload /assets/futures.js null',
      'modulepreload /assets/DeskShell.js null',
      'preload /assets/futures.css null',
      'preload /assets/DeskShell.css null',
    ]);
    expect(preloaded('/home')).toEqual([]);
  });
});
