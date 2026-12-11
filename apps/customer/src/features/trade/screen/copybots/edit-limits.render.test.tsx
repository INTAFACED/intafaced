// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from '../../../../shared/api';
import type { RoomApi } from './api';
import { EditLimits } from './FollowDetail';
import type { WriteGuard } from './guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let sent: unknown[];

const follow = {
  followId: 'f-1',
  permittedMarkets: ['BTC/USDT'],
  sizingMode: 'fixed_amount',
  maxPerMarket: '25',
  maxPerDay: '100',
  relationshipState: 'ACTIVE',
} as Parameters<typeof EditLimits>[0]['follow'];
const api = {
  amendFollow: async (input: unknown) => {
    sent.push(input);
    return { ok: true, data: follow } as ApiResult<unknown>;
  },
} as RoomApi;
const guard: WriteGuard = {
  busy: false,
  locked: false,
  pending: null,
  storageOk: true,
  failure: null,
  setFailure: () => undefined,
  run: async <T,>(_id: unknown, call: () => Promise<ApiResult<T>>, done: (d: T) => void) => {
    const r = await call();
    if (r.ok) done(r.data);
    return r.ok;
  },
  clear: () => undefined,
  settle: () => undefined,
  signedIn: true,
};



beforeEach(() => {
  sent = [];
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Edit limits', () => {

  it('takes focus as it opens, so focus never falls to the page for the dialog to pull back later (issue 8684)', async () => {
    await act(async () =>
      root.render(<EditLimits follow={follow} api={api} guard={guard} desk={null} onDone={() => undefined} onCancel={() => undefined} />),
    );
    expect(document.activeElement).toBe(host.querySelector('section[aria-label="Edit limits"]'));
  });
});
