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
  await act(async () => void (await new Promise<void>((resolve) => setImmediate(resolve))));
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

  it('goes back to Personal, and says so, when the bank no longer lists the business the person last used', async () => {
    savePreferences({ activeProfile: 'business:b2' });
    await mount(fakeApi(() => ({ ok: true, data: [business('b1', 'TEST Coffee')] })));
    expect(latest).toMatchObject({ status: 'ready', active: 'personal', business: null, notice: 'gone' });
  });
});
