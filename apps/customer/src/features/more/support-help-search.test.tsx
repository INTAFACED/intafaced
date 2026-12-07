// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const asked = vi.hoisted(() => [] as unknown[]);
const who = vi.hoisted(() => ({ userId: 'user-1' }));
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  const api = {
    query: async (_module: string, _procedure: string, input?: unknown) => {
      asked.push(input);
      return { ok: true, data: [] };
    },
    mutate: async () => ({ ok: false }),
    // A call by its record reaches this double's query or mutate under the record's module and path.
    call(record: { kind: string; module: string; path: string }, input?: unknown): Promise<unknown> {
      const send = (record.kind === 'query' ? api.query : api.mutate) as (
        module: string,
        path: string,
        input?: unknown,
      ) => Promise<unknown>;
      return send(record.module, record.path, input);
    },
  };
  return { ...real, useApi: () => api, useSession: () => ({ api, userId: who.userId, session: { accessToken: 'token' } }) };
});

import { SupportHelpArticles } from './SupportHelpArticles';
import type { useAction } from './common';

const action = {} as ReturnType<typeof useAction>;
let host: HTMLDivElement, root: Root;
async function mount() {
  root = createRoot(host);
  await act(async () => root.render(<SupportHelpArticles action={action} onStartRequest={() => undefined} />));
  await act(async () => undefined);
}
const field = () => host.querySelector<HTMLInputElement>('input')!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  asked.length = 0;
  who.userId = 'user-1';
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('words carried to the support desk (J-support-public-01 #4)', () => {
  it("never shows another account's kept search", async () => {
    history.replaceState({ supportHelpSearch: { userId: 'user-1', q: 'withdraw' } }, '', '/support');
    who.userId = 'user-2';
    await mount();
    expect(field().value).toBe('');
  });
});
