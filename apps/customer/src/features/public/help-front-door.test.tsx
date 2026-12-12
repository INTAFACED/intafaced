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
  query: undefined as unknown as (module: string, procedure: string, input?: unknown) => Promise<unknown>,
}));

vi.mock('../session', () => {
  const api = {
    query: (module: string, procedure: string, input?: unknown) => world.query(module, procedure, input),
    mutate: async () => ({ ok: false }),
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

import { HelpHome } from './help/HelpHome';

let host: HTMLDivElement, root: Root;
async function mount() {
  await act(async () => {
    root.render(<HelpHome />);
  });
  await act(async () => undefined);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/help');
  world.signedIn = false;
  world.query = async (_module, procedure) =>
    procedure === 'kbLibrary'
      ? { ok: true, data: { categories: [] } }
      : procedure === 'statusPage.read'
        ? { ok: true, data: { overall: 'operational' } }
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
    const search = host.querySelector<HTMLInputElement>('form[data-testid="help-search"] input')!;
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
    expect(host.querySelector<HTMLInputElement>('form[data-testid="help-search"] input')!.value).toBe('lost phone');
    const card = [...host.querySelectorAll('[data-testid="help-request"] button')];
    expect(card.some((button) => button.textContent?.startsWith('Send a request'))).toBe(true);
  });
});

const ANSWER = {
  id: 'kb-test',
  title: 'TEST answer',
  body: 'TEST words',
  sectionId: null,
  version: 1,
  locale: 'en',
  updatedAt: '2026-12-01T00:00:00.000Z',
};
const failedAnswers = () => {
  const answers = world.query;
  world.query = async (module, procedure, input) =>
    procedure === 'kbPopular' ? { ok: false, reason: 'unreachable', message: 'TEST unreachable' } : answers(module, procedure, input);
};

// Catches: "Loading" beside a failed read, and no word of loading while the read waits (#13277).
// The drawn screen has no status line (`project-state decision PR #4839`: an old-screen test may change to the drawn screen
// when what it protected is carried over). Both cases still hold here, as strong: the panel of answers says it is loading,
// and the count the line gave is the head's "Published answers".
describe("the published answers' state (#13277)", () => {
  const published = () => host.querySelector('.app-helphead__figs')?.textContent;
  it('a failed read leaves the loading line out, so no "Loading" sits beside the failure', async () => {
    failedAnswers();
    await mount();
    expect(host.textContent).toContain('The answers could not be loaded.');
    expect(host.textContent).not.toContain('Loading answers');
    expect(published()).toContain('Published answers—');
    expect([...host.querySelectorAll('[role="status"]')].filter((line) => !line.textContent?.trim())).toEqual([]);
  });
  it('the panel says it is loading while the read waits, and the count shows once loaded', async () => {
    let release: (value: unknown) => void = () => undefined;
    const answers = world.query;
    world.query = (module, procedure, input) =>
      procedure === 'kbPopular' ? new Promise((resolve) => (release = resolve)) : answers(module, procedure, input);
    await mount();
    expect(host.textContent).toContain('Loading answers');
    expect(published()).toContain('Published answers—');
    await act(async () => release({ ok: true, data: [ANSWER] }));
    await act(async () => undefined);
    expect(host.textContent).not.toContain('Loading answers');
    expect(published()).toContain('Published answers1');
  });
});

// Catches: two loud buttons after a failed read, a search button on a line of its own, and a contact button stretched across its card.
// The drawn search has no button and the drawn contact card has rows, not a button (`project-state decision PR #4839`), so
// the same three checks read the field, the one "Try again" and the row that sends a request.
describe('the help centre on the app system (#13332, #15110)', () => {
  it('a failed read draws no lime key: Try again is the one grey key of its panel', async () => {
    failedAnswers();
    await mount();
    const retry = [...host.querySelectorAll('button')].filter((button) => button.textContent === 'Try again');
    expect(retry.map((button) => button.className)).toEqual(['app-key app-key--grey']);
    expect([...host.querySelectorAll('.app-key--lime')]).toEqual([]);
  });
  it('the search is one field that Enter sends, with no button on a line of its own', async () => {
    await mount();
    const search = host.querySelector<HTMLFormElement>('form[data-testid="help-search"]')!;
    expect(search.className).toBe('app-helphead__search');
    expect(search.getAttribute('role')).toBe('search');
    expect(search.querySelector(':scope > input')!.getAttribute('aria-label')).toBe('Search answers');
    expect([...search.querySelectorAll('button')]).toEqual([]);
  });
  it('signed in, the contact card sends a request from a quiet row, not a loud or stretched button', async () => {
    world.signedIn = true;
    await mount();
    const send = host.querySelector<HTMLAnchorElement>('[data-testid="contact-card"] [data-testid="help-request"] a')!;
    expect(send.getAttribute('href')).toBe('/support/new');
    expect(send.className).toBe('app-row');
    expect([...host.querySelectorAll('[data-testid="contact-card"] .app-key')]).toEqual([]);
  });
});
