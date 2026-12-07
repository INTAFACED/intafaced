// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Storage } from 'happy-dom';
import { SessionProvider } from '../session';
import { BreakingChangesNotice } from '../developers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root | null = null;
const fetcher = vi.fn();

const jsonResponse = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ result: { data } }), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage());
  vi.stubGlobal('fetch', fetcher);
  fetcher.mockReset();
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(async () => {
  if (root) {
    const mounted = root;
    root = null;
    await act(async () => mounted.unmount());
  }
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function mount(node: React.ReactElement) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(node));
}

describe('Account & Info customer copy (#6177)', () => {
  it('/notice hides developer breaking-changes and retired-endpoints noise when none are published, and shows them when published', async () => {
    fetcher.mockImplementation(async (url: string) => {
      const target = String(url);
      if (target.includes('upcomingChanges')) return jsonResponse({ upcoming: [], retired: [] });
      return new Response(JSON.stringify({ error: { message: 'Unavailable' } }), { status: 401 });
    });
    await mount(
      <SessionProvider>
        <BreakingChangesNotice />
      </SessionProvider>,
    );
    await act(async () => {
      await vi.waitFor(() => expect(fetcher.mock.calls.some(([u]) => String(u).includes('upcomingChanges'))).toBe(true));
    });
    expect(host.querySelector('[data-testid="breaking-changes"]')).toBeNull();
    expect(host.textContent).not.toContain('Retired endpoints');

    // When a breaking change IS published (J-developer-16 #4), it still renders in full.
    fetcher.mockImplementation(async (url: string) => {
      const target = String(url);
      if (target.includes('upcomingChanges')) {
        return jsonResponse({
          upcoming: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              kind: 'changelog',
              title: 'TEST retire old list',
              body: 'TEST call the new list.',
              status: 'published',
              publishedAt: '2026-11-24T00:00:00.000Z',
              startsAt: null,
              endsAt: null,
              version: 1,
              asset: null,
              network: null,
              phase: null,
              category: null,
              audience: 'everyone',
              language: 'en',
              changelog: {
                area: 'trading',
                breaking: true,
                addedOn: '2026-11-24',
                releaseOn: '2027-01-15',
                endpoints: [],
                scopes: [],
                retired: ['GET /api/v1/old-list'],
                before: null,
                after: null,
                migrationNote: null,
              },
            },
          ],
          retired: [
            {
              endpoint: 'GET /api/v1/old-list',
              entryId: '11111111-1111-4111-8111-111111111111',
              title: 'TEST retire old list',
              releaseOn: '2027-01-15',
            },
          ],
        });
      }
      return new Response(JSON.stringify({ error: { message: 'Unavailable' } }), { status: 401 });
    });
    const mounted = root!;
    await act(async () => mounted.unmount());
    root = null;
    await mount(
      <SessionProvider>
        <BreakingChangesNotice />
      </SessionProvider>,
    );
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('[data-testid="breaking-changes"]')).not.toBeNull());
    });
    expect(host.textContent).toContain('Upcoming breaking changes');
    expect(host.textContent).toContain('Retired endpoints');
    expect(host.textContent).toContain('GET /api/v1/old-list');
  });

  it('/notice keeps the breaking-changes section with its refusal and Try again when the read fails, never hides it', async () => {
    let failing = true;
    fetcher.mockImplementation(async (url: string) => {
      const target = String(url);
      if (target.includes('upcomingChanges')) {
        return failing
          ? new Response(JSON.stringify({ error: { message: 'Unavailable' } }), { status: 503 })
          : jsonResponse({ upcoming: [], retired: [] });
      }
      return new Response(JSON.stringify({ error: { message: 'Unavailable' } }), { status: 401 });
    });
    await mount(
      <SessionProvider>
        <BreakingChangesNotice />
      </SessionProvider>,
    );
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('[data-testid="breaking-changes"] [role="alert"]')).not.toBeNull());
    });
    const section = host.querySelector('[data-testid="breaking-changes"]')!;
    expect(section.textContent).toContain('Upcoming breaking changes');
    expect(section.textContent).toContain('Could not load this page.');
    const retry = [...section.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    expect(retry).toBeDefined();
    expect(section.querySelector('a[href="/developers/changelog"]')).not.toBeNull();

    // Try again that finds nothing published leaves the page as an empty read does: no section.
    failing = false;
    await act(async () => retry!.click());
    await act(async () => {
      await vi.waitFor(() => expect(host.querySelector('[data-testid="breaking-changes"]')).toBeNull());
    });
  });
});
