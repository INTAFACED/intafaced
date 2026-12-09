// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const world = vi.hoisted(() => ({
  signedIn: false,
  awaiting: { ok: true, data: { count: 0, longestWaiting: null } } as unknown,
  query: undefined as unknown as (module: string, procedure: string, input?: unknown) => Promise<unknown>,
}));

vi.mock('../session', () => {
  const api = {
    query: (module: string, procedure: string, input?: unknown) => world.query(module, procedure, input),
    mutate: async () => ({ ok: false }),
    // A call by its record reaches this double's query or mutate under the record's module and path.
    call(record: { kind: string; module: string; path: string }, input?: unknown): Promise<unknown> {
      const send = (record.kind === 'query' ? api.query : api.mutate) as (
        module: string,
        path: string,
        input?: unknown,
      ) => Promise<unknown>;
      return send(record.module, record.path, input);
    },
  };
  return {
    useApi: () => api,
    useSession: () => ({
      api,
      userId: world.signedIn ? 'user-1' : null,
      session: world.signedIn ? { accessToken: 'token' } : null,
    }),
  };
});
vi.mock('../more/support-contact', () => ({
  useSupportContact: () => ({ status: 'ready', email: null, phone: null, chatHours: null }),
}));

import { PublicHelp } from './PublicHelp';

let host: HTMLDivElement, root: Root;
async function mount() {
  await act(async () => {
    root.render(<PublicHelp />);
  });
  await act(async () => undefined);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/help');
  world.signedIn = false;
  world.awaiting = { ok: true, data: { count: 0, longestWaiting: null } };
  world.query = async (_module, procedure) =>
    procedure === 'awaitingMine'
      ? world.awaiting
      : procedure === 'kbLibrary'
        ? { ok: true, data: { categories: [] } }
        : { ok: true, data: [] };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('the help centre front door', () => {
  async function searchFor(words: string) {
    const search = host.querySelector<HTMLInputElement>('input[name="help-search"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, words);
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => search.form!.requestSubmit());
    await act(async () => undefined);
  }

  it('under a search with no answer, "Contact support" signs a visitor in and comes back to the form with the words as its subject (J-support-public-02 #1, #2)', async () => {
    await mount();
    await searchFor('lost phone');
    const empty = host.querySelector('[data-testid="help-empty"]')!;
    const contact = [...empty.querySelectorAll('button')].find((b) => b.textContent === 'Contact support')!;
    await act(async () => contact.click());
    const prompt = host.querySelector('[data-testid="request-sign-in"]')!;
    expect(prompt.querySelector('a')!.getAttribute('href')).toBe('/login?redirect=%2Fsupport%2Fnew%3Fsubject%3Dlost%2Bphone');
    expect(host.querySelector<HTMLInputElement>('input[name="help-search"]')!.value).toBe('lost phone');
    // The request button at the top goes to the same form once the search found nothing.
    const top = [...host.querySelectorAll('[data-testid="help-request"] button')].find((b) => b.textContent === 'Send a request')!;
    expect(top).toBeDefined();
  });
});

describe("the catalogue's status line (#13277)", () => {
  const statusLine = () =>
    [...host.querySelectorAll('p.lt-hint[role="status"]')].find(
      (line) => line.textContent?.includes('Loading published answers') || line.textContent?.includes('answers shown'),
    );
  it('a failed read leaves the line out, so no "Loading" sits beside the failure', async () => {
    const answers = world.query;
    world.query = async (module, procedure, input) =>
      procedure === 'searchKb' ? { ok: false, reason: 'unreachable', message: 'TEST unreachable' } : answers(module, procedure, input);
    await mount();
    expect(host.textContent).toContain('Trying again reloads the same list of answers.');
    expect(host.textContent).not.toContain('Loading published answers');
    expect([...host.querySelectorAll('p[role="status"]')].filter((line) => !line.textContent?.trim())).toEqual([]);
  });
  it('the line says it is loading while the read waits, and the count once loaded', async () => {
    let release: (value: unknown) => void = () => undefined;
    const answers = world.query;
    world.query = (module, procedure, input) =>
      procedure === 'searchKb' ? new Promise((resolve) => (release = resolve)) : answers(module, procedure, input);
    await mount();
    expect(statusLine()?.textContent).toBe('Loading published answers…');
    await act(async () => release({ ok: true, data: [] }));
    await act(async () => undefined);
    expect(statusLine()?.textContent).toBe('0 answers shown · up to 100');
  });
});

describe('the help centre on the desk kit (#13332)', () => {
  const primaries = () =>
    host.querySelectorAll(
      '[data-variant="primary"], .lt-button-primary, .lit-button:not([data-variant]), .lt-button:not(.lt-button-secondary)',
    );
  it('a failed read draws one primary button, the search, and Try again and the contact card are secondary', async () => {
    const answers = world.query;
    world.query = async (module, procedure, input) =>
      procedure === 'searchKb' ? { ok: false, reason: 'unreachable', message: 'TEST unreachable' } : answers(module, procedure, input);
    await mount();
    const search = host.querySelector<HTMLFormElement>('form[data-testid="help-search"]')!;
    const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again');
    expect(retry).toBeDefined();
    expect(retry!.getAttribute('data-variant')).toBe('secondary');
    expect([...primaries()]).toEqual([search.querySelector('button[type="submit"]')]);
  });
  it('the search button sits on its field row, not on a line of its own', async () => {
    await mount();
    const search = host.querySelector<HTMLFormElement>('form[data-testid="help-search"]')!;
    expect(search.className).toBe('lt-field-row');
    // A search row: the kit reads its words from the start, not the end it gives amounts.
    expect(search.getAttribute('role')).toBe('search');
    expect(search.querySelector(':scope > button[type="submit"]')).not.toBeNull();
    expect(search.querySelector(':scope > .lt-field input[name="help-search"]')).not.toBeNull();
  });
  it("signed in, the contact card's button is secondary and sized to its words", async () => {
    world.signedIn = true;
    await mount();
    const desk = host.querySelector<HTMLAnchorElement>('[data-testid="contact-card"] a[href="/support"]')!;
    expect(desk.className).toBe('lt-button lt-button-secondary');
    expect(desk.parentElement!.className).toBe('lt-actions');
  });
});
