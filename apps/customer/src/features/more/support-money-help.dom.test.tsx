// @vitest-environment happy-dom
// A trader whose deposit has not shown up finds, in Help, the article on deposits and withdrawals with the venue's
// network, minimum, fee and time, and can file a request under a deposits and withdrawals topic.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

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

vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  const api = {
    query: async (_module: string, path: string, input?: { q?: string }) => {
      if (path === 'kbRelated') return { ok: true, data: [] };
      if (path !== 'searchKb') return { ok: false, reason: 'unavailable', message: 'TEST off' };
      const q = (input?.q ?? '').toLowerCase();
      // svc-support's search matches the title a key shows; "Deposits and withdrawals" holds both words.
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
      const send = (record.kind === 'query' ? api.query : api.mutate) as (
        module: string,
        path: string,
        input?: unknown,
      ) => Promise<unknown>;
      return send(record.module, record.path, input);
    },
  };
  const held = { api, userId: 'user-1', session: { accessToken: 'token' } };
  return { ...real, useApi: () => api, useSession: () => held };
});

import { betaRoomList } from '../../app/beta-volt';
import { isHiddenPath } from '../../app/feature-registry';
import { rooms } from '../../app/navigation';
import betaScreens from '../../app/beta-screens.json';
import { SupportHelpArticles } from './SupportHelpArticles';
import { Support } from './Support';
import type { useAction } from './common';

let host: HTMLDivElement,
  root: Root | null = null;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // The beta's own build, where the walk saw both missing: its room list keeps the custodial deposit room off.
  vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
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
  await act(async () => root!.render(<SupportHelpArticles action={{} as ReturnType<typeof useAction>} onStartRequest={() => undefined} />));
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
  it('runs in the beta build, where the custodial deposit room is off', () => {
    expect(isHiddenPath('/uc/recharge')).toBe(true);
  });

  it.each(['deposit', 'withdrawal'])('searching "%s" finds the article with the venue’s network, minimum, fee and time', async (words) => {
    await search(words);
    expect(host.textContent).not.toContain('No article matches');
    const article = await openArticle('Deposits and withdrawals');
    const terms = article.querySelector('[data-testid="help-money-terms"]')!;
    expect(terms).toBeTruthy();
    expect(terms.querySelector('[data-testid="venue-test"]')).toBeTruthy();
    expect(cell(terms, 'network')).toBe('TEST chain');
    expect(cell(terms, 'minimum')).toBe('5 USDC');
    expect(cell(terms, 'deposit-fee')).toContain('network fee your wallet shows');
    expect(cell(terms, 'deposit-time')).toBe('Credited once the network confirms it 3 times');
    expect(cell(terms, 'withdraw-fee')).toBe('1 USDC');
    expect(cell(terms, 'network-fee')).toBe('not published by the venue');
    expect(cell(terms, 'withdraw-time')).toBe('About 5 min, as the venue says');
  });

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

describe('New request offers a deposits and withdrawals topic (#14803)', () => {
  it('lists "Deposits and withdrawals" among the topics', async () => {
    history.replaceState(null, '', '/support/new');
    root = createRoot(host);
    await act(async () => root!.render(<Support path="/support/new" />));
    await act(async () => undefined);
    const options = [...host.querySelectorAll('select option')].map((o) => o.textContent);
    expect(options).toContain('Deposits and withdrawals');
  });
});
