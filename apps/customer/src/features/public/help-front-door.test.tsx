// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestSessionProvider } from '../session';

const world = vi.hoisted(() => ({
  signedIn: false,
  contact: { status: 'ready', email: null, phone: null, chatHours: null, replyTime: null } as Record<string, unknown>,
  query: (async () => ({ ok: true, data: [] })) as (module: string, procedure: string, input?: unknown) => Promise<unknown>,
}));

const api = {
  query: (module: string, procedure: string, input?: unknown) => world.query(module, procedure, input),
  mutate: async () => ({ ok: false }),
  call(record: { kind: string; module: string; path: string }, input?: unknown): Promise<unknown> {
    const send = (record.kind === 'query' ? api.query : api.mutate) as (module: string, path: string, input?: unknown) => Promise<unknown>;
    return send(record.module, record.path, input);
  },
};
vi.mock('../more/support-contact', () => ({
  useSupportContact: () => world.contact,
}));

import { PublicHelp } from './PublicHelp';

let host: HTMLDivElement, root: Root;
async function mount() {
  await act(async () => {
    root.render(
      <TestSessionProvider
        value={{
          api,
          userId: world.signedIn ? 'user-1' : null,
          session: world.signedIn ? ({ accessToken: 'token' } as never) : null,
        }}
      >
        <PublicHelp />
      </TestSessionProvider>,
    );
  });
  await act(async () => undefined);
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/help');
  world.signedIn = false;
  world.contact = { status: 'ready', email: null, phone: null, chatHours: null, replyTime: null };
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

const ARTICLES = [
  ['kb-funding', 'When funding is paid', 'Longs and shorts pay each other a small amount.'],
  ['kb-withdraw', 'Withdraw to your wallet', 'A withdrawal moves money from your trading account.'],
].map(([id, title, body]) => ({ id, titleKey: 'support.kb.stored.title', bodyKey: 'support.kb.stored.body', title, body, language: 'en' }));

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

  // Catches: what is typed here reaching our server, which keeps a search that finds nothing, and a whole question finding no article.
  it('finds the answer to a question on the device, and sends no part of a key typed by mistake', async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const answers = world.query;
    world.query = async (module, procedure, input) => {
      sent.push(`${procedure} ${JSON.stringify(input)}`);
      return procedure === 'kbPopular' ? { ok: true, data: ARTICLES } : answers(module, procedure, input);
    };
    await mount();
    const key = '9f3c7a51d2e84b06'.repeat(4);
    for (const words of [key.slice(0, 6), key.slice(0, 14), key]) {
      await searchFor(words);
      await act(async () => void (await vi.advanceTimersByTimeAsync(700)));
    }
    await searchFor('how do I withdraw money');
    const found = host.querySelector('[data-testid="help-matches"]')!;
    expect(found.textContent).toContain('Withdraw to your wallet');
    expect(found.textContent).not.toContain('When funding is paid');
    expect(sent.filter((request) => request.includes(key.slice(0, 4)) || request.includes('withdraw money'))).toEqual([]);
    vi.useRealTimers();
  });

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

// Catches: "Loading" beside a failed read, and no word of loading while the read waits.
// The drawn screen has no status line (`project-state decision PR #4839`: an old-screen test may change to the drawn screen
// when what it protected is carried over). Both cases still hold here, as strong: the panel of answers says it is loading,
// and the count the line gave is the head's "Published answers".
describe("the published answers' state (#13277)", () => {
  const published = () => host.querySelector(':is(.app-helphead__figs, .help-figures)')?.textContent;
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

describe('Ask a person, under the search', () => {
  const ask = () => host.querySelector<HTMLElement>(':is(.app-helphead, .help-find) [data-testid="help-ask"]');
  const card = () => host.querySelector<HTMLElement>('[data-testid="contact-card"]')!;

  // Catches: Ask a person drifting below the topics or into Talk to a person, or a made-up reply time shown before the owner sets one; the journeys accept the row anywhere on the page and types allow any string.
  it('sits right under the search and, with no reply time set, says how a person answers and no time', async () => {
    await mount();
    const search = host.querySelector('form[data-testid="help-search"]')!;
    expect(search.nextElementSibling?.classList.contains('app-helphead__ask')).toBe(true);
    expect(ask()?.textContent).toContain('Ask a person');
    expect(ask()?.textContent).toContain('A person answers here and by email');
    expect(host.querySelector('[data-testid="support-reply-time"]')).toBeNull();
  });

  // Catches: the owner's reply time read but not drawn, or drawn beside the unset line; the record's schema only proves the field crosses the wire.
  it("shows the owner's reply time once it is set", async () => {
    world.contact = { ...world.contact, replyTime: 'Replies in about 2 hours' };
    await mount();
    expect(ask()?.querySelector('[data-testid="support-reply-time"]')?.textContent).toBe('Replies in about 2 hours');
    expect(ask()?.textContent).not.toContain('A person answers here and by email');
  });

  // Catches: the row linking to a list instead of a new request, or a signed-out visitor sent away from Help; routes typecheck either way.
  it('signed in, it opens a new request; signed out, it asks for a sign-in in place', async () => {
    world.signedIn = true;
    await mount();
    expect(ask()?.closest('a')?.getAttribute('href') ?? ask()?.getAttribute('href')).toBe('/support/new');
    await act(async () => root.unmount());
    root = createRoot(host);
    world.signedIn = false;
    await mount();
    await act(async () => ask()!.click());
    expect(host.querySelector(':is(.app-helphead, .help-find) [data-testid="request-sign-in"]')).not.toBeNull();
  });

  // Catches: the "not set" rows or a placeholder address coming back while the owner has set neither; a blank setting renders as valid markup.
  it('shows no "not set" row and no address or mail link while no email or phone is set', async () => {
    await mount();
    expect(card().textContent).not.toMatch(/not set/);
    expect(host.querySelector('[data-testid="support-email-unset"], [data-testid="support-phone-unset"]')).toBeNull();
    expect(host.querySelector('a[href^="mailto:"], a[href^="tel:"]')).toBeNull();
    expect(host.textContent).not.toMatch(/[^\s@]+@[^\s@]+\.[A-Za-z]{2,}/);
  });
});
