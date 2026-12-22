// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { P2P_ACCESS_ELIGIBILITY, P2P_FIAT_LIST, P2P_INSTRUMENTS_METHODS_LIST, P2P_OFFERS_PAGE } from '@intafaced/contracts/p2p-procedures';
import { TestSessionProvider } from '../session';
import { P2P } from './P2P';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = 'a0000000-0000-4000-8000-000000000001';
const pending = () => new Promise<never>(() => {});
const answers: { loaded: Record<string, () => Promise<unknown>> } = { loaded: {} };

const sessionApi = {
  canWrite: () => true,
  call: (record: { path: string }) => (answers.loaded[record.path] ?? pending)(),
  query: (_module: string, path: string) => (answers.loaded[path] ?? pending)(),
  mutate: (_module: string, path: string) => (answers.loaded[path] ?? pending)(),
  guard: { status: () => undefined, restore: () => Promise.resolve() },
};

const withSession = (node: ReactNode) => <TestSessionProvider value={{ userId: USER, api: sessionApi }}>{node}</TestSessionProvider>;

const render = (path: string) => {
  vi.stubGlobal('location', {
    pathname: path.split('?')[0],
    search: '',
    hash: '',
    origin: 'https://app.test',
    href: `https://app.test${path}`,
  });
  return renderToStaticMarkup(withSession(<P2P path={path} />));
};
const current = (html: string) =>
  [...html.matchAll(/<a[^>]*aria-current="page"[^>]*>(.*?)<\/a>/g)].map((match) => match[1]!.replace(/<[^>]*>/g, ''));

const shut: (() => void)[] = [];
async function loadedBoard() {
  type Sample = Record<'offerPage' | 'methods' | 'fiat' | 'eligibility', () => unknown>;
  const world = await vi.importActual<Sample>('./p2p-board/p2p.fixtures.mjs');
  const read = (data: unknown) => async () => ({ ok: true, data });
  answers.loaded = {
    [P2P_OFFERS_PAGE.path]: read(world.offerPage()),
    [P2P_INSTRUMENTS_METHODS_LIST.path]: read(world.methods()),
    [P2P_FIAT_LIST.path]: read(world.fiat()),
    [P2P_ACCESS_ELIGIBILITY.path]: read(world.eligibility()),
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  shut.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await act(async () => root.render(withSession(<P2P path="/p2p" />)));
  expect(host.querySelectorAll('[data-offer-id]').length, 'the loaded board lists its offers').toBeGreaterThan(0);
  return host;
}

describe('person-to-person rooms with nothing chosen', () => {
  beforeEach(() => vi.unstubAllGlobals());
  afterEach(() => {
    answers.loaded = {};
    for (const close of shut.splice(0)) close();
  });

  it('/chat with no order asks which order, links to Your orders, and marks one tab only', () => {
    const html = render('/chat');
    expect(html).toContain('Choose an order');
    expect(html).toMatch(/<a[^>]*href="\/uc\/order"[^>]*>Go to Your orders<\/a>/);
    expect(html).not.toContain('The request was refused');
    expect(html).not.toContain('Try again');
    expect(current(html)).toEqual(['Your orders']);
  });

  it('the Offers tab is the only one marked on the board a phone draws', async () => {
    const page = Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number }): void };
    page.setViewport({ width: 390 });
    shut.push(() => page.setViewport({ width: 1024 }));
    const board = await loadedBoard();
    const marked = [...board.querySelectorAll('[role="tab"][aria-selected="true"], a[aria-current="page"]')];
    expect(marked.map((tab) => tab.textContent)).toEqual(['Offers']);
    expect(current(render('/p2p/access')), 'the rooms row the old board carried is on Trading access').toEqual(['Trading access']);
  });

  it('/uc/ad/update with no offer is headed Edit offer, never Create an offer, and links to Your offers', () => {
    const html = render('/uc/ad/update');
    expect(html).toMatch(/<h1[^>]*>Edit offer<\/h1>/);
    expect(html).not.toContain('Create an offer');
    expect(html).toContain('Pick an offer to edit');
    expect(html).toMatch(/<a[^>]*href="\/uc\/ad"[^>]*>Go to Your offers<\/a>/);
    expect(html).not.toContain('<input');
    expect(html).not.toContain('Service readiness');
  });

  it('/uc/ad/create keeps its own heading', () => {
    expect(render('/uc/ad/create')).toMatch(/<h1[^>]*>Create an offer<\/h1>/);
  });

  it('the counterparty room explains what it is for and where to go, instead of one line', () => {
    const html = render('/checkuser');
    expect(html).toContain('Choose a counterparty');
    expect(html).toContain('the other person in a trade');
    expect(html).toMatch(/<a[^>]*href="\/p2p"[^>]*>Browse offers<\/a>/);
    expect(html).toMatch(/<a[^>]*href="\/uc\/order"[^>]*>Go to Your orders<\/a>/);
  });

  it('the offer board no longer talks about windows, references or responses', async () => {
    const board = await loadedBoard();
    await act(async () => board.querySelector<HTMLButtonElement>('[data-testid="p2p-verification"]')!.click());
    const text = board.textContent;
    expect(text, 'the old "Open a specific offer" sits in the sheet the Verification row opens').toContain('Open a specific offer');
    expect(text, 'the old "Refresh offers" is the drawn Refresh, in the Offers head').toContain('Refresh');
    expect(text, 'the old empty or filled list is the drawn one, with its footer').toContain('Showing open offers');
    expect(board.innerHTML).not.toMatch(/known offer reference|offer window|per response|complete history/i);
  });
});
