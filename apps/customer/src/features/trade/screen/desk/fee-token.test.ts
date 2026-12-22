import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../../app/beta-volt';
import { rooms } from '../../../../app/navigation';
import betaScreens from '../../../../app/beta-screens.json';
import type { ApiClient } from '../../../../shared/api';
import { feeTokenChoice, feeTokenFetcher, type FeeToken } from './fee-token';

afterEach(() => {
  vi.unstubAllGlobals();
});

const TERMS = { asset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } };
const ready = (data: FeeToken) => ({ status: 'ready' as const, data, asOf: 0 });
const LADDER = [
  { minStake: '0', discountBps: 0 },
  { minStake: '100', discountBps: 2000 },
];

describe('whether an order can pay its fee in the token', () => {
  const full = ready({ terms: TERMS, access: { staked: '150', discountBps: 2000 }, accessRefused: null, ladder: LADDER });

  it.each([
    ['no terms are published', ready({ terms: null, access: null, accessRefused: null, ladder: null }), 'BTC', 'limit', true, 'no_terms'],
    ['the schedule has not answered', { status: 'loading' as const }, 'BTC', 'limit', true, 'no_terms'],
    ['the order receives the token itself', full, 'IFC', 'limit', true, 'received'],
    ['no price is published for the fee asset', full, 'ETH', 'limit', true, 'no_price'],
    ['no one is signed in', full, 'BTC', 'limit', false, 'signed_out'],
    ['the order is a stop', full, 'BTC', 'stop_limit', true, 'order_type'],
    ['the order is a bracket', full, 'BTC', 'bracket', true, 'order_type'],
    [
      'the stake discount is not published',
      ready({ terms: TERMS, access: null, accessRefused: 'token.params_unset', ladder: null }),
      'BTC',
      'limit',
      true,
      'no_discount',
    ],
  ] as const)('is not offered when %s, and says why', (_name, source, receive, type, signedIn, reason) => {
    expect(feeTokenChoice(source, receive, type, signedIn)).toMatchObject({ kind: 'not_offered', reason });
  });
});

describe('the reads', () => {
  function api(answers: Record<string, unknown>) {
    const calls: string[] = [];
    const client = {
      rest: async (path: string) => {
        calls.push(path);
        return answers[path];
      },
      call: async (record: { module: string; path: string }) => {
        calls.push(`${record.module}.${record.path}`);
        return answers[`${record.module}.${record.path}`];
      },
    } as unknown as ApiClient;
    return { client, calls };
  }
  const signal = new AbortController().signal;

  it('skips svc-token calls when /token is hidden on the beta', async () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const terms = api({ '/fees/published': { ok: true, data: { feeToken: TERMS } } });
    expect(await feeTokenFetcher(terms.client, true)(signal)).toEqual({
      ok: true,
      data: { terms: TERMS, access: null, accessRefused: null, ladder: null },
    });
    expect(terms.calls).toEqual(['/fees/published']);
  });
});
