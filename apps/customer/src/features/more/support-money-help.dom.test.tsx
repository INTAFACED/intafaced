// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ARTICLES = [
  {
    id: 'kb-orders-status',
    titleKey: 'support.kb.orders_status.title',
    bodyKey: 'support.kb.orders_status.body',
    version: 1,
    revision: 1,
    published: true,
  },
  {
    id: 'kb-deposit-withdraw-honest',
    titleKey: 'support.kb.deposit_withdraw.title',
    bodyKey: 'support.kb.deposit_withdraw.body',
    version: 1,
    revision: 1,
    published: true,
  },
];
const venue = vi.hoisted(() => ({ status: null as unknown, fees: null as unknown }));
const STATUS = {
  enabled: true,
  available: true,
  test: true,
  label: 'TEST',
  chainId: 84532,
  deposit: {
    chainId: 84532,
    token: '0x000000000000000000000000000000000000d011',
    tokenDecimals: 6,
    address: '0x00000000000000000000000000000000de905170',
    asset: 'USDC',
    minimum: '5.000000',
    confirmations: 3,
    network: 'TEST chain',
  },
};
const FEES = {
  venueId: 'test-venue',
  asOf: '2026-12-09T00:00:00.000Z',
  value: {
    venue: { id: 'test-venue', displayName: 'TEST venue' },
    schedule: { tiers: null, volumeAsset: 'USDC', volumeDays: 14 },
    markets: [],
    withdrawal: { asset: 'USDC', fee: { known: true, value: '1' }, networkFee: { known: false }, arrivalSeconds: 300 },
    test: true,
  },
};

import { betaRoomList } from '../../app/beta-volt';
import { rooms } from '../../app/navigation';
import betaScreens from '../../app/beta-screens.json';
import { TestSessionProvider } from '../session';
import { SupportHelpArticles } from './SupportHelpArticles';
import type { useAction } from './common';

const api = {
  query: async (_module: string, path: string, input?: { q?: string }) => {
    if (path === 'kbRelated') return { ok: true, data: [] };
    if (path !== 'searchKb') return { ok: false, reason: 'unavailable', message: 'TEST off' };
    const q = (input?.q ?? '').toLowerCase();
    const words = { 'kb-orders-status': 'order status', 'kb-deposit-withdraw-honest': 'deposits and withdrawals' } as Record<
      string,
      string
    >;
    return { ok: true, data: ARTICLES.filter((a) => q === '' || words[a.id]!.includes(q)) };
  },
  mutate: async () => ({ ok: false }),
  canWrite: () => true,
  rest: async (path: string, schema: { parse: (value: unknown) => unknown }) => {
    const body = path === '/venue/status' ? venue.status : path === '/venue/fees' ? venue.fees : undefined;
    return body === undefined ? { ok: false, reason: 'unavailable', message: 'TEST off' } : { ok: true, data: schema.parse(body) };
  },
  call(record: { kind: string; module: string; path: string }, input?: unknown): Promise<unknown> {
    const send = (record.kind === 'query' ? api.query : api.mutate) as (module: string, path: string, input?: unknown) => Promise<unknown>;
    return send(record.module, record.path, input);
  },
};
const heldSession = { api, userId: 'user-1', session: { accessToken: 'token' } };

let host: HTMLDivElement,
  root: Root | null = null;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: false }));
  venue.status = STATUS;
  venue.fees = FEES;
  history.replaceState(null, '', '/support');
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  vi.unstubAllGlobals();
});

async function search(words: string) {
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <TestSessionProvider value={heldSession}>
        <SupportHelpArticles action={{} as ReturnType<typeof useAction>} onStartRequest={() => undefined} />
      </TestSessionProvider>,
    ),
  );
  await act(async () => undefined);
  const field = host.querySelector<HTMLInputElement>('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => host.querySelector<HTMLFormElement>('form')!.requestSubmit());
  await act(async () => undefined);
}

async function openArticle(title: string) {
  const details = [...host.querySelectorAll('details')].find((d) => d.querySelector('summary')?.textContent === title);
  expect(details, `no article titled ${title}`).toBeTruthy();
  await act(async () => {
    details!.open = true;
    details!.dispatchEvent(new Event('toggle'));
  });
  await act(async () => undefined);
  await act(async () => undefined);
  return details!;
}

const cell = (scope: Element, name: string) => scope.querySelector(`[data-cell="${name}"]`)?.textContent;

describe('Help answers a deposit question (#14803)', () => {
  it('a term the venue does not publish reads "not published", never a made-up figure', async () => {
    venue.status = { ...STATUS, deposit: { ...STATUS.deposit, minimum: null, confirmations: null, network: null } };
    venue.fees = { ...FEES, value: { ...FEES.value, withdrawal: null } };
    await search('deposit');
    const terms = (await openArticle('Deposits and withdrawals')).querySelector('[data-testid="help-money-terms"]')!;
    for (const name of ['network', 'minimum', 'deposit-time', 'withdraw-fee', 'network-fee', 'withdraw-time'])
      expect(cell(terms, name), name).toBe('not published by the venue');
  });

  it('with the venue door off, the article says so instead of showing terms', async () => {
    venue.status = { enabled: false };
    await search('deposit');
    const terms = (await openArticle('Deposits and withdrawals')).querySelector('[data-testid="help-money-terms"]')!;
    expect(terms.querySelector('[data-terms="off"]')).toBeTruthy();
    expect(terms.querySelector('[data-cell]')).toBeNull();
  });
});
