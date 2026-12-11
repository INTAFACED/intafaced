// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiClient } from '../../shared/api';
import { savePreferences } from '../../shared/preferences';
import { useProfiles, type Profiles } from './use-profiles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const USER = '00000000-0000-4000-8000-000000000001';
const business = (id: string, name: string, status = 'active') => ({
  id,
  name,
  assetId: 'USDT',
  spendThreshold: '0',
  status,
  createdAt: '2026-10-20T00:00:00.000Z',
});

let host: HTMLDivElement;
let root: Root | null = null;
let latest: Profiles | null = null;
let reads: Array<{ module: string; procedure: string; input: unknown }> = [];

function Probe({ api, userId }: { api: ApiClient; userId: string | null }) {
  latest = useProfiles(api, userId);
  return null;
}
/** The identity service's verification level: a tier, or a reply that is not a level (`unread`). */
type Level = 'none' | 'basic' | 'full' | 'institutional' | 'unread';
const levelReply = (level: Level) =>
  level === 'unread'
    ? { ok: false, reason: 'error', message: 'identity unreachable' }
    : { ok: true, data: { tier: level, tradingOnly: level === 'basic', records: [] } };
const fakeApi = (answer: () => unknown, level: Level = 'full'): ApiClient =>
  ({
    query: async (module: string, procedure: string, input: unknown) => {
      if (module === 'identity' && procedure === 'kyc.status') return levelReply(level);
      reads.push({ module, procedure, input });
      return answer();
    },
    // A call by its record is the same read, named by the record's module and path.
    async call(
      this: { query: (m: string, p: string, i: unknown) => Promise<unknown> },
      record: { module: string; path: string },
      input: unknown,
    ) {
      return this.query(record.module, record.path, input);
    },
  }) as unknown as ApiClient;
async function mount(api: ApiClient, userId: string | null = USER) {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Probe api={api} userId={userId} />));
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  latest = null;
  reads = [];
  localStorage.clear();
  savePreferences({ activeProfile: 'personal' });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('useProfiles', () => {
  it('reads the bank business list with an explicit page size and offers what comes back', async () => {
    await mount(fakeApi(() => ({ ok: true, data: [business('b1', 'TEST Coffee'), business('b2', 'TEST Closed', 'closed')] })));
    expect(reads).toEqual([{ module: 'bank', procedure: 'business.list', input: { limit: 50 } }]);
    expect(latest?.status).toBe('ready');
    expect(latest?.businesses.map((row) => row.name)).toEqual(['TEST Coffee']);
    expect(latest?.active).toBe('personal');
  });

  it('puts the person in a business they chose and belong to', async () => {
    savePreferences({ activeProfile: 'business:b1' });
    await mount(fakeApi(() => ({ ok: true, data: [business('b1', 'TEST Coffee')] })));
    expect(latest?.active).toBe('business:b1');
    expect(latest?.business?.name).toBe('TEST Coffee');
    expect(latest?.notice).toBeNull();
  });

  it('falls back to Personal with a notice when the stored business is not theirs, and does not rewrite the stored choice', async () => {
    savePreferences({ activeProfile: 'business:removed' });
    await mount(fakeApi(() => ({ ok: true, data: [business('b1', 'TEST Coffee')] })));
    expect(latest?.active).toBe('personal');
    expect(latest?.business).toBeNull();
    expect(latest?.notice).toBe('gone');
    expect(JSON.parse(localStorage.getItem('intafaced.customer.view.v1') ?? '{}').activeProfile).toBe('business:removed');
  });

  it('shows Personal only, marked unread, when the bank list cannot be read, and offers no business', async () => {
    savePreferences({ activeProfile: 'business:b1' });
    await mount(fakeApi(() => ({ ok: false, reason: 'error', message: 'bank.business_list_limit_unset' })));
    expect(latest?.status).toBe('unread');
    expect(latest?.businesses).toEqual([]);
    expect(latest?.active).toBe('personal');
    expect(latest?.notice).toBeNull();
  });

  it('asks the bank nothing for a trader verified below its level, and offers Personal alone (issue 14402)', async () => {
    for (const level of ['none', 'basic'] as const) {
      reads = [];
      await mount(fakeApi(() => ({ ok: false, status: 403, reason: 'forbidden', code: 'denied.kyc_required', message: '' }), level));
      expect(reads).toEqual([]);
      expect(latest?.status).toBe('ready');
      expect(latest?.businesses).toEqual([]);
      expect(latest?.active).toBe('personal');
      act(() => root?.unmount());
      root = null;
    }
  });

  it('asks the bank when the level is institutional, or cannot be read: the bank decides', async () => {
    for (const level of ['institutional', 'unread'] as const) {
      reads = [];
      await mount(fakeApi(() => ({ ok: true, data: [business('b1', 'TEST Coffee')] }), level));
      expect(reads).toEqual([{ module: 'bank', procedure: 'business.list', input: { limit: 50 } }]);
      expect(latest?.businesses.map((row) => row.name)).toEqual(['TEST Coffee']);
      act(() => root?.unmount());
      root = null;
    }
  });

  it('reads nothing when signed out', async () => {
    await mount(
      fakeApi(() => ({ ok: true, data: [] })),
      null,
    );
    expect(reads).toEqual([]);
    expect(latest?.active).toBe('personal');
  });
});
