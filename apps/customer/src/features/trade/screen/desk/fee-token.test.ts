import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../../app/beta-volt';
import { rooms } from '../../../../app/navigation';
import betaScreens from '../../../../app/beta-screens.json';
import type { ApiClient } from '../../../../shared/api';
import { feeTokenFetcher } from './fee-token';

afterEach(() => {
  vi.unstubAllGlobals();
});

const TERMS = { asset: 'IFC', perUnit: { BTC: '50000', USDT: '2' } };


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
