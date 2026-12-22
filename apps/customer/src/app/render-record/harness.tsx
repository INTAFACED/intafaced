import { act } from 'react';
import GLOBAL_CSS from '../../shared/styles.css?raw';
import { createRoot } from 'react-dom/client';
import { vi } from 'vitest';
import { fixtureAnswer, SIGNED_OUT, VIEW } from '../../../../../tooling/ci/look-gate/fixture-answer.mjs';
import { ON_PHONE } from './phone-lines';

export const FROZEN = Date.parse('2026-10-21T12:00:00Z');
const ORIGIN = 'http://127.0.0.1:3200';
const SCREENS = { desktop: { width: 1024, height: 768 }, phone: { width: 390, height: 844 } };
/** External: happy-dom 21's MediaQueryList reports its first change only from no match to match, so a page drawn on the desktop hears one resize before it becomes a phone. */
const screenOf = (product: keyof typeof SCREENS) =>
  (Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number; height: number }): void }).setViewport(SCREENS[product]);

type Answer = { status: number; json: unknown } | 'network-down' | null;
export type Part = {
  name: string;
  route: string;
  answer?: (call: { module: string | null; procedure: string; method: string }) => Answer;
  act?: (root: HTMLElement) => Promise<void> | void;
};

function call(href: string) {
  const { pathname } = new URL(href);
  const trpc = pathname.match(/^\/api\/([a-z0-9-]+)\/trpc\/(.+)$/);
  return trpc ? { module: trpc[1]!, procedure: decodeURIComponent(trpc[2]!) } : { module: null, procedure: pathname };
}

function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pinIds(html: string) {
  const seen = new Map<string, string>();
  return html.replace(/_r_[0-9a-z]+_/g, (id) => {
    if (!seen.has(id)) seen.set(id, `_r_${seen.size + 1}_`);
    return seen.get(id)!;
  });
}

function counted() {
  let uuid = 0;
  return () => `00000000-0000-4000-8000-${String(++uuid).padStart(12, '0')}` as `${string}-${string}-${string}-${string}-${string}`;
}

const GC_AT = 512e6;
function collectAbove(bytes: number) {
  if (process.memoryUsage().heapUsed > bytes) (globalThis as { gc?: () => void }).gc?.();
}

const tick = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

export async function renderPart(part: Part): Promise<string> {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('intafaced.customer.view.v1', JSON.stringify(VIEW));
  screenOf('desktop');
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  const style = document.createElement('style');
  style.textContent = GLOBAL_CSS;
  document.head.append(style);
  document.documentElement.removeAttribute('data-look');
  let inFlight = 0;
  vi.setSystemTime(FROZEN);
  vi.spyOn(Math, 'random').mockImplementation(seeded(20261026));
  vi.spyOn(crypto, 'randomUUID').mockImplementation(counted());
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    inFlight++;
    try {
      const href = new URL(input instanceof Request ? input.url : String(input), ORIGIN).href;
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const own = part.answer?.({ ...call(href), method }) ?? null;
      if (own === 'network-down') throw new TypeError('Failed to fetch');
      const answer =
        own ??
        fixtureAnswer(href, method, typeof init?.body === 'string' ? init.body : '', {
          signedIn: !SIGNED_OUT.includes(part.route),
          now: FROZEN,
        });
      return answer
        ? new Response(JSON.stringify(answer.json), { status: answer.status, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ error: { code: 'look_gate.no_services', message: 'No services run in the look gate.' } }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
    } finally {
      inFlight--;
    }
  });
  history.replaceState(null, '', part.route);
  const { SessionProvider } = await import('../../features/session/session');
  const { App } = await import('../App');
  const host = document.createElement('div');
  host.id = 'root';
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <SessionProvider>
        <App />
      </SessionProvider>,
    ),
  );
  const settle = async () => {
    let last = '';
    let still = 0;
    for (let i = 0; i < 1500 && still < 8; i++) {
      await tick();
      const now = host.innerHTML;
      still =
        inFlight === 0 && now === last && !host.querySelector('.room-loading, .loading--room, .app-skel[aria-busy="true"]') ? still + 1 : 0;
      last = now;
    }
    return still >= 8;
  };
  let settled = await settle();
  if (settled && part.act) {
    await act(async () => part.act!(host));
    settled = await settle();
  }
  const desktop = host.innerHTML;
  if (settled) {
    await act(async () => {
      window.dispatchEvent(new Event('resize'));
      screenOf('phone');
    });
    settled = await settle();
  }
  const html = pinIds(settled ? `${desktop}${ON_PHONE}${host.innerHTML}` : `<!-- never settled -->${host.innerHTML}`);
  await act(async () => root.unmount());
  (await import('../../data/poll')).setDefaultPoller(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  collectAbove(GC_AT);
  return html;
}
