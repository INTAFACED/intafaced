import { expect, it, vi } from 'vitest';
import type { WatchedScan as Kept } from '@intafaced/contracts/notify-scan-procedures';
import type { ApiClient } from '../../shared/api';
import { pauseScan, readScans, shownScan, watchScan } from './scan-alerts-later';

const NOW = Date.parse('2026-12-31T13:00:00Z');
const kept: Kept = {
  id: '33333333-3333-4333-8333-333333333333',
  scanId: 'a1',
  name: 'Oversold',
  ask: { span: 1, which: 'all', floor: 1_000_000, when: [{ of: 'rsi', way: 'below', than: 30 }] },
  active: true,
  createdAt: '2026-12-31T10:00:00.000Z',
  checkedAt: '2026-12-31T12:59:30.000Z',
  rang: { at: '2026-12-31T12:20:00.000Z', symbols: ['SOL-PERP'] },
};
const api = (answer: unknown) => {
  const call = vi.fn(async () => answer);
  return { call, client: { call } as Partial<ApiClient> as ApiClient };
};

// Catches: a scan nobody has looked at for an hour shown as if it would still tell them.
it('says so when our service has not been able to look', () => {
  expect(shownScan(kept, NOW)).toMatchObject({ says: 'RSI 14 · 1h below 30', paused: false, why: null, rang: { markets: ['SOL-PERP'] } });
  expect(shownScan({ ...kept, checkedAt: '2026-12-31T11:00:00.000Z' }, NOW).why).toMatch(/^Nobody has been able to look since /);
  expect(shownScan({ ...kept, checkedAt: '2026-12-31T11:00:00.000Z', active: false }, NOW)).toMatchObject({ paused: true, why: null });
});
// Catches: a service that can't read the markets offered as one that watches with the app closed.
it('offers no watching with the app closed where our service can’t look', async () => {
  const { signal } = new AbortController();
  expect((await readScans(api({ ok: true, data: { kept: true, scans: [kept] } }).client, signal)).ok).toBe(true);
  expect((await readScans(api({ ok: true, data: { kept: false, scans: [] } }).client, signal)).ok).toBe(false);
});
// Catches: a refused or unanswered watch told as one that runs.
it('tells what became of a watch in words, and sends none for a visitor', async () => {
  const scan = { id: 'a1', name: 'Oversold', ask: kept.ask };
  const yes = api({ ok: true, data: { scan: kept } });
  expect(await watchScan({ api: yes.client, user: 'one' }, scan)).toEqual({
    words: expect.stringMatching(/^Watching Oversold, also with/),
  });
  expect(await watchScan({ api: yes.client, user: null }, scan)).toMatchObject({ refused: 'next.scan_sign_in' });
  expect(yes.call).toHaveBeenCalledTimes(1);
  const full = api({ ok: false, reason: 'error', message: 'notify.scan_limit', code: 'notify.scan_limit', status: 409 });
  expect(await watchScan({ api: full.client, user: 'one' }, scan)).toMatchObject({
    refused: 'next.scan_many',
    words: expect.stringContaining('10 scans'),
  });
  const silent = api({ ok: false, reason: 'uncertain', message: 'x' });
  expect(await pauseScan(silent.client, kept.id, true)).toMatchObject({ refused: 'next.scan_unanswered' });
});
