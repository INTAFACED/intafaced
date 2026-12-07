// @vitest-environment happy-dom
// J-bank-01 #7: after a reload with a business chosen, the bank's reads wait for the business list instead of
// asking as Personal in the gap. Deterministic: the list's answer is held, and the reads are counted before and after it.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import type { Profiles } from '../../session';
import type { ApiClient } from '../../../shared/api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const USER = '00000000-0000-4000-8000-000000000001';
const BUSINESS = 'business:00000000-0000-4000-8000-0000000000b1';

let reads: Array<{ path: string; input: unknown }> = [];
let answerList: (rows: unknown[]) => void = () => {};
const api: ApiClient = {
  async call(record: { module: string; path: string }, input: unknown) {
    // The identity service's level: verified to the bank's level, so the business list is asked for (issue 14402).
    if (record.module === 'identity' && record.path === 'kyc.status')
      return { ok: true, data: { tier: 'full', tradingOnly: false, records: [] } };
    if (record.path === 'business.list')
      return new Promise((resolve) => {
        answerList = (rows) => resolve({ ok: true, data: rows });
      });
    reads.push({ path: record.path, input });
    return new Promise(() => {});
  },
} as never;
let profiles: Profiles | null = null;

vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ api, userId: USER, mode: profiles?.business ? 'Business' : 'Personal', profiles }),
}));
const { useProfiles } = await import('../../session');
const { OnboardingBanner } = await import('./OnboardingBanner');
const { useBankRecord } = await import('../components');
const { BANK_ACCOUNTS_PROFILE } = await import('@intafaced/contracts/bank-accounts-procedures');

function Profile() {
  useBankRecord(BANK_ACCOUNTS_PROFILE, { profile: profiles?.active ?? 'personal' });
  return null;
}
function App() {
  profiles = useProfiles(api, USER);
  return (
    <>
      <OnboardingBanner />
      <Profile />
    </>
  );
}

let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  reads = [];
  localStorage.clear();
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});
/** Lets every answered promise run and React commit what it set: no clock, only the microtask queue. */
const settle = async () => {
  for (let i = 0; i < 5; i++) await act(async () => {});
};

it('holds every profile-carrying bank read while a stored business is unproved, then asks as that business', async () => {
  savePreferences({ activeProfile: BUSINESS });
  root = createRoot(host);
  await act(async () => root!.render(<App />));
  await settle();
  expect(profiles?.unproved).toBe(true);
  expect(reads, 'no read asks as Personal before the list answers').toEqual([]);

  await act(async () =>
    answerList([
      {
        id: BUSINESS.slice('business:'.length),
        name: 'Studio TEST',
        assetId: 'USDT',
        spendThreshold: '10',
        status: 'active',
        createdAt: '2026-11-01T00:00:00.000Z',
      },
    ]),
  );
  await settle();
  expect(profiles?.unproved).toBe(false);
  expect(reads.map((r) => r.path).sort()).toEqual(['accounts.profile', 'bankAccount.onboarding']);
  for (const read of reads) expect(read.input, read.path).toEqual({ profile: BUSINESS });
});

it('asks as Personal at once when Personal is the stored choice', async () => {
  savePreferences({ activeProfile: 'personal' });
  root = createRoot(host);
  await act(async () => root!.render(<App />));
  await settle();
  expect(profiles?.unproved).toBe(false);
  expect(reads.map((r) => r.path).sort()).toEqual(['accounts.profile', 'bankAccount.onboarding']);
  for (const read of reads) expect(read.input, read.path).toEqual({ profile: 'personal' });
});
