import { describe, expect, it } from 'vitest';
import type { IdentityWatchlist, IdentityWatchlistsPort, IdentityWatchlistsResult } from '@intafaced/contracts';
import { NotifyService } from '../notify-service.js';
import { MemoryNotifyStore } from '../store.js';
import { AlertService, NO_ALERT_LIMITS } from './service.js';
import { MemoryAlertStore } from './store.js';
import { runAlertSweepPass } from './sweep-driver.js';
import type { MarkSource } from './types.js';
import { MemoryWatchRuleStore, WatchRuleService } from './watch-rules.js';

const NOW = new Date('2026-11-07T08:00:00Z');
const DIRECTORY = new Map([
  ['BTC/USDT', 'm-btc'],
  ['ETH/USDT', 'm-eth'],
  ['IFC/USDT', 'm-ifc'],
]);

function rig(opts: { max?: number | null; lists?: IdentityWatchlist[] | null; directory?: Map<string, string> | null } = {}) {
  let lists: IdentityWatchlist[] | null =
    opts.lists === undefined ? [{ id: 'majors', name: 'TEST majors', symbols: ['BTC/USDT', 'ETH/USDT'] }] : opts.lists;
  let directory = opts.directory === undefined ? DIRECTORY : opts.directory;
  const reads: string[] = [];
  const port: IdentityWatchlistsPort = {
    async read({ userId }): Promise<IdentityWatchlistsResult> {
      reads.push(userId);
      return lists === null ? { state: 'unavailable', code: 'identity.watchlists_unavailable' } : { state: 'read', lists };
    },
  };
  const marks: MarkSource = { kind: 'live', quote: async (_m, at) => ({ kind: 'ok', price: '1', at: at ?? new Date() }) };
  const alertStore = new MemoryAlertStore();
  const alerts = new AlertService(alertStore, marks, new NotifyService(new MemoryNotifyStore(), { fanoutEnabled: true }), undefined, {
    ...NO_ALERT_LIMITS,
    maxActivePrice: opts.max === undefined ? 20 : opts.max,
  });
  const store = new MemoryWatchRuleStore(alertStore);
  const rules = new WatchRuleService(alerts, store, port, async () => directory);
  return {
    alerts,
    rules,
    store,
    reads,
    setLists: (next: IdentityWatchlist[] | null) => (lists = next),
    setDirectory: (next: Map<string, string> | null) => (directory = next),
  };
}

const create = (r: ReturnType<typeof rig>, over: Partial<{ listId: string; targetPrice: string }> = {}) =>
  r.rules.create({ userId: 'u1', listId: 'majors', condition: 'greater_than', targetPrice: '100000', ...over }, NOW);

describe('watchlist alerts', () => {

  it('a list holding venue markets still watches its other markets, now and on each sweep', async () => {
    const r = rig({ lists: [{ id: 'majors', name: 'TEST majors', symbols: ['BTC-PERP', 'BTC/USDT', 'xyz:TSLA-PERP', 'ETH/USDT'] }] });
    const made = await create(r);
    expect(made.alerts.map((a) => a.marketId)).toEqual(['m-btc', 'm-eth']);
    r.setLists([{ id: 'majors', name: 'TEST majors', symbols: ['BTC-PERP', 'BTC/USDT', 'xyz:TSLA-PERP', 'ETH/USDT', 'IFC/USDT'] }]);
    await runAlertSweepPass(
      r.alerts,
      {
        onComplete: () => undefined,
        onError: (err) => {
          throw err;
        },
      },
      r.rules,
    );
    expect((await r.alerts.list('u1')).map((a) => a.marketId).sort()).toEqual(['m-btc', 'm-eth', 'm-ifc']);
    const [rule] = await r.rules.list('u1');
    expect(rule).toMatchObject({ markets: ['m-btc', 'm-eth', 'm-ifc'], lastSyncCode: null });
  });








});


