import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compare, dec, ZERO } from '../../../data/decimal';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { exchange, OWNER } from './exchange.testkit';

const T0 = Date.parse('2026-12-25T10:19:00.000Z');
const SCALE = Math.max(1, Number(process.env.PULL_THE_PLUG_FUZZ_SCALE ?? (process.env.CI ? '4' : '1')));
const MARKETS = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'] as const;

function makeRng(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
    chance: (p: number) => next() < p,
  };
}

function makeBox(initial = new Map<string, string>()) {
  const kept = new Map(initial);
  let failNextSet = false;
  const box: Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'> = {
    getItem: (k) => kept.get(k) ?? null,
    setItem: (k, v) => {
      if (failNextSet && k.includes('.unanswered.')) {
        failNextSet = false;
        throw new Error('TEST: browser storage quota exceeded');
      }
      kept.set(k, v);
    },
    removeItem: (k) => void kept.delete(k),
    key: (i) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size;
    },
  };
  return {
    kept,
    box,
    failNextHoldWrite: () => void (failNextSet = true),
    heldCount: () => [...kept.keys()].filter((k) => k.includes('.unanswered.')).length,
  };
}

describe(
  'PULL THE PLUG — Novel Round 6: full-stack createOrders engine interruption fuzzing (project-state#5683)',
  { timeout: 60_000 },
  () => {
    beforeEach(() => {
      vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
      vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
      return () => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
      };
    });

    async function running<T>(job: Promise<T>): Promise<T> {
      let done = false;
      const mark = () => void (done = true);
      job.then(mark, mark);
      while (!done) await vi.advanceTimersByTimeAsync(100);
      return job;
    }

    it('Novel Round 6: randomized cuts, reloads, localStorage failures, double-presses, competing tabs/devices, and closesAll across createOrders never duplicate an order or leak past storage failure', async () => {
      const SEEDS = 40 * SCALE;
      let totalOps = 0;

      for (let seed = 1; seed <= SEEDS; seed += 1) {
        const rng = makeRng(6000 + seed * 313);
        const x = exchange();
        const own = makeBox();
        let tab = x.tab({ box: own.box as Storage });

        const draftFor = (
          market: (typeof MARKETS)[number],
          kind: 'open_limit' | 'open_market' | 'open_with_stop' | 'close_half' | 'close_all',
        ): Draft => {
          const px = market === 'BTC-PERP' ? '49000' : market === 'ETH-PERP' ? '2900' : '95';
          const stop = market === 'BTC-PERP' ? '47000' : market === 'ETH-PERP' ? '2700' : '85';
          const size = market === 'BTC-PERP' ? '0.01' : market === 'ETH-PERP' ? '0.1' : '1';
          if (kind === 'close_all') return { do: 'close', market, share: '1', kind: 'market' };
          if (kind === 'close_half') return { do: 'close', market, share: '0.5', kind: 'market' };
          if (kind === 'open_market')
            return { do: 'open', market, side: 'long', kind: 'market', size: { in: 'base', amount: size }, stop: 'none', target: 'none' };
          if (kind === 'open_with_stop')
            return { do: 'open', market, side: 'long', kind: 'limit', price: px, size: { in: 'base', amount: size }, stop, target: 'none' };
          return {
            do: 'open',
            market,
            side: 'long',
            kind: 'limit',
            price: px,
            size: { in: 'base', amount: size },
            stop: 'none',
            target: 'none',
          };
        };

        const OPS = 12;
        for (let step = 0; step < OPS; step += 1) {
          totalOps += 1;
          const market = rng.pick(MARKETS);
          const heldSize = dec(x.held(market)) ?? ZERO;
          const scenario = rng.pick([
            'normal_open',
            'cut_after_then_reload',
            'cut_before_then_reload',
            'storage_throw_before_send',
            'double_press_same_review',
            'two_tabs_race_same_order',
            'two_devices_same_order',
            'closes_all_bypasses_open_hold',
            'stop_refused_with_entry',
            'spot_buy_and_cut',
          ] as const);

          // Clear transient faults at start of each operation.
          x.faults.clear();
          x.state.onTheWay = null;

          if (scenario === 'spot_buy_and_cut') {
            const spotDraft: Draft = {
              do: 'open',
              market: 'SOL-USDC',
              side: 'long',
              kind: 'limit',
              price: '95',
              size: { in: 'base', amount: '0.1' },
              stop: 'none',
              target: 'none',
            };
            const rev = await running(tab.review(spotDraft));
            if ('refused' in rev) continue;
            const cutAfter = rng.chance(0.5);
            x.faults.set('SOL-USDC', cutAfter ? 'cut after' : 'cut before');
            const out = await running(tab.send(rev));
            expect(out.result, `seed=${seed} step=${step} spot cut`).toBe('unanswered');
            x.faults.clear();

            // Reload browser tab with same localStorage -> must block SOL-USDC while unanswered, then settle accurately!
            tab = x.tab({ box: own.box as Storage });
            expect(await running(tab.review(spotDraft))).toMatchObject({ refused: 'next.held' });
            const stop = tab.start();
            await vi.advanceTimersByTimeAsync(180_000);
            stop();
            expect(own.heldCount()).toBe(0);
            if (cutAfter) {
              // Next review MUST hear next.arrived once before allowing another order!
              const nextRev = await running(tab.review(spotDraft));
              expect(nextRev, `seed=${seed} step=${step} arrived spot order did not warn next.arrived`).toMatchObject({
                refused: 'next.arrived',
              });
            }
            continue;
          }

          if (scenario === 'storage_throw_before_send') {
            const draft = draftFor(market, 'open_limit');
            const rev = await running(tab.review(draft));
            if ('refused' in rev) continue;
            const ordersBefore = x.orders.size;
            const tookBefore = x.took.length;
            own.failNextHoldWrite();
            const { finally: origFinally } = Promise.prototype;
            vi.spyOn(Promise.prototype, 'finally').mockImplementation(function (this: Promise<unknown>, then) {
              const copy = origFinally.call(this, then);
              copy.catch(() => undefined);
              return copy;
            });
            const out = await running(tab.send(rev));
            vi.mocked(Promise.prototype.finally).mockRestore();
            expect(out.result, `seed=${seed} step=${step} storage throw must refuse before leaving`).toBe('refused');
            // Strict invariant: NOTHING reached the exchange when hold write threw!
            expect(x.orders.size, `seed=${seed} step=${step} order leaked after storage throw`).toBe(ordersBefore);
            expect(x.took.length, `seed=${seed} step=${step} fill leaked after storage throw`).toBe(tookBefore);
            continue;
          }

          if (scenario === 'double_press_same_review') {
            const draft = draftFor(market, rng.chance(0.5) ? 'open_market' : 'open_limit');
            const rev = await running(tab.review(draft));
            if ('refused' in rev) continue;
            const ordersBefore = x.orders.size;
            const [o1, o2, o3] = await running(Promise.all([tab.send(rev), tab.send(rev), tab.send(rev)]));
            expect(o1).toEqual(o2);
            expect(o2).toEqual(o3);
            expect(x.orders.size - ordersBefore, `seed=${seed} step=${step} double press sent >1 order`).toBeLessThanOrEqual(1);
            continue;
          }

          if (scenario === 'two_tabs_race_same_order') {
            const draft = draftFor(market, 'open_limit');
            const tab2 = x.tab({ box: own.box as Storage });
            const [r1, r2] = await running(Promise.all([tab.review(draft), tab2.review(draft)]));
            if ('refused' in r1 || 'refused' in r2) continue;
            const ordersBefore = x.orders.size;
            const [o1, o2] = await running(Promise.all([tab.send(r1), tab2.send(r2)]));
            const acceptedCount = [o1, o2].filter((o) => o.result === 'accepted').length;
            expect(acceptedCount, `seed=${seed} step=${step} two tabs both accepted same review`).toBeLessThanOrEqual(1);
            expect(x.orders.size - ordersBefore, `seed=${seed} step=${step} two tabs placed >1 order`).toBeLessThanOrEqual(1);
            continue;
          }

          if (scenario === 'two_devices_same_order') {
            // Two independent devices (separate localStorage & locks!) reviewing identical order: server reviewedAt blocks duplicate!
            const draft = draftFor(market, 'open_limit');
            const dev2 = x.device();
            const [r1, r2] = await running(Promise.all([tab.review(draft), dev2.review(draft)]));
            if ('refused' in r1 || 'refused' in r2) continue;
            const ordersBefore = x.orders.size;
            const o1 = await running(tab.send(r1));
            const o2 = await running(dev2.send(r2));
            if (o1.result === 'accepted') {
              expect(o2.result, `seed=${seed} step=${step} second device duplicated identical order`).toBe('refused');
            }
            expect(x.orders.size - ordersBefore, `seed=${seed} step=${step} two devices placed >1 identical order`).toBeLessThanOrEqual(1);
            continue;
          }

          if (scenario === 'cut_after_then_reload' || scenario === 'cut_before_then_reload') {
            const draft = draftFor(market, rng.chance(0.5) ? 'open_with_stop' : 'open_limit');
            const rev = await running(tab.review(draft));
            if ('refused' in rev) continue;
            const cutAfter = scenario === 'cut_after_then_reload';
            x.faults.set(market, cutAfter ? 'cut after' : 'cut before');
            const out = await running(tab.send(rev));
            expect(out.result).toBe('unanswered');
            x.faults.clear();

            // Reload tab: MUST hold market back until settled!
            tab = x.tab({ box: own.box as Storage });
            expect(await running(tab.review(draft))).toMatchObject({ refused: 'next.held' });

            // Advance and let ask() settle the hold.
            const stop = tab.start();
            await vi.advanceTimersByTimeAsync(180_000);
            stop();
            expect(own.heldCount(), `seed=${seed} step=${step} hold stuck after settle`).toBe(0);

            if (cutAfter) {
              // Arrived order MUST warn next.arrived once before allowing another review!
              const check = await running(tab.review(draft));
              expect(check, `seed=${seed} step=${step} arrived order missed next.arrived`).toMatchObject({ refused: 'next.arrived' });
            } else {
              // Never-arrived order allows clean retry without false next.arrived!
              const check = await running(tab.review(draft));
              expect('refused' in check && check.refused === 'next.arrived').toBe(false);
            }
            continue;
          }

          if (scenario === 'closes_all_bypasses_open_hold') {
            // Ensure a position exists first, create an unanswered open hold in that market, then prove closesAll stays FREE!
            if (heldSize === ZERO) {
              const openRev = await running(tab.review(draftFor(market, 'open_market')));
              if ('refused' in openRev) continue;
              await running(tab.send(openRev));
            }
            const stuckOpen = await running(tab.review(draftFor(market, 'open_limit')));
            if ('refused' in stuckOpen) continue;
            x.faults.set(market, 'cut before');
            const lostOut = await running(tab.send(stuckOpen));
            expect(lostOut.result).toBe('unanswered');
            x.faults.clear();

            // Another open is blocked (next.held), but closing 100% at market (closesAll) MUST still go through!
            expect(await running(tab.review(draftFor(market, 'open_limit')))).toMatchObject({ refused: 'next.held' });
            const closeRev = await running(tab.review(draftFor(market, 'close_all')));
            expect('refused' in closeRev, `seed=${seed} step=${step} closesAll was blocked by open hold`).toBe(false);
            if (!('refused' in closeRev)) {
              const closed = await running(tab.send(closeRev));
              expect(closed.result).toBe('accepted');
              expect(x.held(market)).toBe('0');
            }
            // Settle the pending open hold so future ops stay clean.
            const stop = tab.start();
            await vi.advanceTimersByTimeAsync(180_000);
            stop();
            continue;
          }

          if (scenario === 'stop_refused_with_entry') {
            const draft = draftFor(market, 'open_with_stop');
            const rev = await running(tab.review(draft));
            if ('refused' in rev) continue;
            const restingBefore = x.resting(market).length;
            x.faults.set(market, 'stops');
            const out = await running(tab.send(rev));
            x.faults.clear();
            // Entry rested without its requested stop -> engine MUST take it back cleanly!
            expect(out.result, `seed=${seed} step=${step} resting entry kept without stop`).toBe('refused');
            expect(x.resting(market).length, `seed=${seed} step=${step} unguarded resting order left behind`).toBe(restingBefore);
            continue;
          }

          // normal_open or close_half
          const kind = heldSize > ZERO && rng.chance(0.5) ? 'close_half' : 'open_market';
          const rev = await running(tab.review(draftFor(market, kind)));
          if (!('refused' in rev)) {
            const out = await running(tab.send(rev));
            expect(['accepted', 'refused'] as Outcome['result'][]).toContain(out.result);
          }
        }

        // Global ruler invariant on exchange(): every clientOrderId in x.took was filled <= its order's amount (never duplicated!).
        const filledByKey = new Map<string, bigint>();
        for (const t of x.took) {
          filledByKey.set(t.key, (filledByKey.get(t.key) ?? ZERO) + (dec(t.filled) ?? ZERO));
        }
        for (const [id, filled] of filledByKey) {
          const order = x.orders.get(id);
          if (order) {
            expect(compare(filled, dec(order.amount)!) <= 0, `seed=${seed} order ${id} overfilled ${filled} > ${order.amount}`).toBe(true);
          }
        }
        void OWNER;
      }

      expect(totalOps).toBeGreaterThanOrEqual(480 * SCALE);
    });
  },
);
