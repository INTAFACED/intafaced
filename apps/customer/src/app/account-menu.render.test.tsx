// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const USER = '12345678-1234-4234-8234-123456789abc';
const world = vi.hoisted(() => ({
  reads: {} as Record<string, () => Promise<unknown>>,
  profiles: {} as unknown,
  navigated: [] as string[],
}));
vi.mock('./location', async (original) => {
  const real = await original<typeof import('./location')>();
  return { ...real, navigate: (to: string) => void world.navigated.push(to) };
});

import { AccountMenuBody } from './AccountMenu';
import { savePreferences } from '../shared/preferences';
import { TestSessionProvider } from '../features/session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
let closed = 0;
let signedOut = 0;
const ok = (data: unknown) => () => Promise.resolve({ ok: true, data });
const profiles = (over: Record<string, unknown> = {}) => ({
  status: 'ready',
  businesses: [],
  active: 'personal',
  business: null,
  notice: null,
  reload: vi.fn(),
  ...over,
});
const tick = () => act(async () => void (await new Promise<void>((resolve) => setImmediate(resolve))));
async function open() {
  root = createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider
        value={{
          userId: USER,
          profiles: world.profiles,
          api: {
            query: (_module: string, procedure: string) => world.reads[procedure]!(),
            call: (record: { path: string }) => world.reads[record.path]!(),
          },
        }}
      >
        <AccountMenuBody close={() => closed++} onSignOut={() => signedOut++} />
      </TestSessionProvider>,
    ),
  );
  await tick();
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  closed = 0;
  signedOut = 0;
  world.navigated = [];
  world.profiles = profiles();
  world.reads = {
    me: ok({ userId: USER, handle: 'test_user' }),
    'profile.get': ok({ displayName: 'TEST Person', locale: 'en', region: null, version: 1 }),
    'kyc.status': ok({ tier: 'basic', records: [] }),
  };
  localStorage.clear();
  savePreferences({ activeProfile: 'personal', language: 'en' });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('account menu', () => {
  it('names a level the trading checks cleared as for trading (J-cex-spot-01 #3)', async () => {
    world.reads['kyc.status'] = ok({ tier: 'basic', tradingOnly: true, records: [] });
    await open();
    expect(host.querySelector('[data-testid="account-summary"]')!.textContent).toContain('Verification: Basic, for trading');
  });
});
