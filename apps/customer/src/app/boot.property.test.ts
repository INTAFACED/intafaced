// @vitest-environment happy-dom
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOOT_SCRIPT, VIEW_KEY } from './boot';

// The boot frame in index.html is the page's own markup, outside #root: while it stays in the page, hidden or not,
// every selector a page or a test writes for its own parts (a table's tbody, a heading) can also match the frame's.
// So the frame is in the page exactly while the page is marked for it, on every path, preference and ending.

const html = document.documentElement;
const frame = () => document.getElementById('boot-frame');

type Step = 'shell' | 'home' | 'other' | 'empty' | 'error' | { readonly wait: number };

const path = fc.oneof(
  fc.constantFrom('/', '/home', '/home/'),
  fc.constantFrom('/trade', '/money', '/pay', '/homes', '/home/x', '/academy/videos'),
);
const view = fc.constantFrom<object | string | undefined>(undefined, { layoutMode: 'simple' }, { layoutMode: 'pro' }, '{not json');
const step: fc.Arbitrary<Step> = fc.oneof(
  fc.constantFrom<Step>('shell', 'home', 'other', 'empty', 'error'),
  fc.integer({ min: 0, max: 9000 }).map((wait) => ({ wait })),
);

const ROOT: Record<'shell' | 'home' | 'other' | 'empty', string> = {
  shell: '<header class="tb">intafaced</header><main><div class="loading" role="status">Opening room…</div></main>',
  home: '<main><div data-testid="if-home" class="if-home"></div></main>',
  other: '<main><div class="legacy-room"><h1>Your money, trading and payments</h1></div></main>',
  empty: '',
};

async function settle() {
  await vi.advanceTimersByTimeAsync(0);
  await new Promise<void>((resolve) => queueMicrotask(resolve));
}

function marked(where: string) {
  const shown = html.getAttribute('data-boot') === 'home';
  expect({ where, frameInPage: frame() !== null }).toEqual({ where, frameInPage: shown });
}

afterEach(() => {
  vi.useRealTimers();
  html.removeAttribute('data-boot');
  localStorage.clear();
});

describe('the boot frame', () => {
  // Catches: a new early return, ending or error path in the boot script that takes the page's mark off but leaves the
  // hidden frame in the page, so a page's own selectors (a bare tbody) also match the frame's table and a change that
  // passed alone breaks the others' journeys once merged. The script is a string, so types and lint never read it,
  // and the example cases walk a few fixed paths and endings, not every path, preference and order of events.
  it('is in the page exactly while the page is marked for it, on every path, preference and order of events', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await fc.assert(
      fc.asyncProperty(path, view, fc.array(step, { maxLength: 8 }), async (at, preference, steps) => {
        history.replaceState(null, '', at);
        localStorage.clear();
        if (typeof preference === 'string') localStorage.setItem(VIEW_KEY, preference);
        else if (preference) localStorage.setItem(VIEW_KEY, JSON.stringify(preference));
        html.removeAttribute('data-boot');
        document.body.innerHTML = '<div id="boot-frame"><table><tbody><tr><td></td></tr></tbody></table></div><div id="root"></div>';
        try {
          new Function(BOOT_SCRIPT)();
          await settle();
          marked(`${at} at start`);
          for (const s of steps) {
            if (s === 'error') window.dispatchEvent(new Event('error'));
            else if (typeof s === 'string') document.getElementById('root')!.innerHTML = ROOT[s];
            else vi.advanceTimersByTime(s.wait);
            await settle();
            marked(`${at} after ${JSON.stringify(s)}`);
          }
          window.dispatchEvent(new Event('error'));
          await settle();
          expect(html.hasAttribute('data-boot'), `${at} once done`).toBe(false);
          expect(frame(), `${at} once done`).toBeNull();
        } finally {
          window.dispatchEvent(new Event('error'));
          vi.clearAllTimers();
        }
      }),
      { seed: Math.floor(Math.random() * 2 ** 31), includeErrorInReport: true },
    );
  });
});
