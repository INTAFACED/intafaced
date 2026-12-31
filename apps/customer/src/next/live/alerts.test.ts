import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlertList } from '../../features/notifications/screen/notify-api';
import type { Watch } from '@intafaced/contracts/alert-watch';
import type { Known, Market, Quote } from '../plug';
import { earlierAlerts } from './alert-refresh';
import { createAlerts, type AlertsDeps } from './alerts';
import { cell } from './cell';
import type { Answer, Store } from './store';

const partial = <T>(some: Partial<T>): T => some as T;
type PriceAlert = AlertList['items'][number];
const T0 = '2026-12-27T04:00:00.000Z';
const ID = '11111111-1111-4111-8111-111111111111';
const row = (over: Partial<PriceAlert> = {}) =>
  ({
    id: ID,
    userId: 'ann',
    marketId: 'BTC-PERP',
    market: { kind: 'venue', symbol: 'BTC-PERP' },
    kind: 'price',
    direction: 'above',
    condition: 'greater_than',
    targetPrice: '95000',
    status: 'active',
    firedAt: null,
    createdAt: T0,
    frequency: 'once',
    message: null,
    expiresAt: null,
    ...over,
  }) as PriceAlert;
const listOf = (items: readonly PriceAlert[]): AlertList => ({
  items: [...items],
  evaluation: { markSource: 'live', canFire: true, code: null },
});
function plain<T>(first: T): Store<T> & { set(next: T): void } {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (tell) => (all.add(tell), () => void all.delete(tell)),
    set(next) {
      now = next;
      for (const tell of all) tell();
    },
  };
}
const SILENT = { ok: false, reason: 'unreachable', message: 'No answer.' };
const FULL = { ok: false, reason: 'error', status: 412, code: 'alert.quota_reached', message: 'alert.quota_reached' };

/** Our service with its rows. Every question waits until the test answers it, and the page reads the list again only when the test says so. */
function world(rows: PriceAlert[] = [row()]) {
  const state = { rows, listDead: false };
  const asked: { path: string; input: Record<string, unknown>; answer(what?: unknown): Promise<void> }[] = [];
  const call = (record: { path: string }, input: Record<string, unknown>) => {
    const path = record.path.replace('notify.', '');
    if (path === 'alerts') return Promise.resolve(state.listDead ? SILENT : { ok: true, data: listOf(state.rows) });
    return new Promise((done) => {
      asked.push({
        path,
        input,
        /** Without `what` the service does it. */
        async answer(what) {
          if (what === undefined) {
            if (path === 'deleteAlert') {
              state.rows = state.rows.filter((one) => one.id !== input.id);
              done({ ok: true, data: { deleted: true } });
            } else {
              const { id: which = '22222222-2222-4222-8222-222222222222', market: _market, kind: _kind, ...rest } = input;
              const is = { ...(state.rows.find((one) => one.id === which) ?? row({ id: which as string })), ...rest } as PriceAlert;
              state.rows = [...state.rows.filter((one) => one.id !== which), is];
              done({ ok: true, data: { alert: is } });
            }
          } else done(what);
          for (let i = 0; i < 20; i += 1) await Promise.resolve();
        },
      });
    });
  };
  const userId = plain<string | null>('ann');
  const kept = plain<Answer<AlertList>>({ value: listOf(rows), at: 1 });
  const newest = cell<AlertList | null>({ is: 'known', value: null, at: 0 });
  const quote: Known<Quote> = { is: 'known', value: partial<Quote>({ mark: '90000' }), at: 1 };
  const alerts = createAlerts({
    api: () => partial<ReturnType<AlertsDeps['api']>>({ call: call as ReturnType<AlertsDeps['api']>['call'] }),
    userId,
    kept,
    newest,
    rang: plain<Answer<never[]>>({ value: [], at: 1 }),
    quota: plain<Answer<never>>({ missing: 'loading' }),
    ways: plain<Answer<never[]>>({ value: [], at: 1 }),
    again: () => undefined,
    markets: cell<readonly Market[]>({ is: 'known', value: [partial<Market>({ id: 'BTC-PERP', priceStep: () => '1' })], at: 1 }),
    quote: () => cell(quote),
    permission: () => 'default',
  });
  const heard = vi.fn();
  alerts.watch(heard);
  let at = 1;
  return {
    alerts,
    state,
    asked,
    userId,
    heard,
    /** The page reads the list again. An answer that says the same as the last one leaves the old one in its place. */
    read() {
      const value = listOf(state.rows);
      newest.set({ is: 'known', value, at: (at += 1) });
      const now = kept.read();
      if (!('value' in now) || JSON.stringify(now.value) !== JSON.stringify(value)) kept.set({ value, at });
    },
    open(user: string, theirs: PriceAlert[]) {
      state.rows = theirs;
      userId.set(user);
      kept.set({ value: listOf(theirs), at: (at += 1) });
    },
    /** What the screens show: where each alert stands, and how. */
    shows() {
      const now = alerts.read();
      return 'value' in now ? now.value.list.map((one) => `${one.price} ${one.state}`) : now;
    },
  };
}

beforeEach(() => void vi.useFakeTimers({ now: Date.parse(T0) }));

describe('an alert while our service has not answered', () => {
  // Catches: a crossing between the press and the answer showing a false pause with an undo.
  it.each(['fired', 'expired', 'cancelled', 'active', 'stopped'] as const)(
    'reports a pause only for a stopped alert, including after a lost response (%s)',
    async (status) => {
      for (const lost of [false, true]) {
        const page = world();
        const result = page.alerts.pause(ID, true);
        const alert = row({ status });
        page.state.rows = [alert];
        await page.asked[0]!.answer(lost ? SILENT : { ok: true, data: { alert } });
        const answer = await result;
        if (status === 'stopped') expect(answer).toEqual({ done: true });
        else expect(answer).toHaveProperty('refused');
      }
    },
  );
  // Catches: a dragged alert that jumps back to its old price until the list was read again, or one that says it watches at a price nobody has saved
  // yet, on which a person relies (#19375). No type knows when an answer comes.
  it('stands where it was let go, says that it is being saved, and stays there once it is', async () => {
    const page = world();
    const answer = page.alerts.change(ID, { price: '96000' });
    expect(page.heard).toHaveBeenCalled();
    expect(page.shows()).toEqual(['96000 saving']);
    await page.asked[0]!.answer();
    expect(await answer).toMatchObject({ id: ID, price: '96000', state: 'watching' });
    // The list that the page has is still the old one.
    expect(page.shows()).toEqual(['96000 watching']);
    page.read();
    expect(page.shows()).toEqual(['96000 watching']);
    // A list that is read later always wins.
    page.state.rows = [row({ targetPrice: '97000' })];
    page.read();
    expect(page.shows()).toEqual(['97000 watching']);
  });

  // Catches: a new alert that shows twice, or as one that watches, before our service has it (#19375).
  it('stands at once when it is made, stays one alert for two presses, and goes when it is refused', async () => {
    const page = world([]);
    const [first, second] = [
      page.alerts.make({ market: 'BTC-PERP', price: '95000' }),
      page.alerts.make({ market: 'BTC-PERP', price: '95000' }),
    ];
    expect(page.shows()).toEqual(['95000 saving']);
    expect(page.asked).toHaveLength(1);
    // It can be in the list before its own answer is here.
    page.state.rows = [row()];
    page.read();
    expect(page.shows()).toEqual(['95000 saving']);
    await page.asked[0]!.answer({ ok: true, data: { alert: row() } });
    expect(await first).toEqual(await second);
    expect(page.shows()).toEqual(['95000 watching']);

    const full = page.alerts.make({ market: 'BTC-PERP', price: '99000' });
    expect(page.shows()).toContain('99000 saving');
    await page.asked[1]!.answer(FULL);
    expect(await full).toMatchObject({ refused: 'next.alert_many' });
    expect(page.shows()).toEqual(['95000 watching']);
  });

  // Catches: a refused price that stays on the screen as if somebody watched it (#19375).
  it('goes back to where it was when it is refused, with the words of the refusal', async () => {
    const page = world();
    const answer = page.alerts.change(ID, { price: '96000' });
    await page.asked[0]!.answer({ ok: false, reason: 'error', status: 412, message: 'alert.not_editable' });
    expect(await answer).toMatchObject({ refused: 'next.alert_over' });
    expect(page.shows()).toEqual(['95000 watching']);
  });

  // Catches: an unanswered change that is shown as saved or as refused while nobody knows, or a doubt that never ends (#19375).
  it('says that it isn’t sure without an answer, until a list tells', async () => {
    const page = world();
    page.state.listDead = true;
    const moved = page.alerts.change(ID, { price: '96000' });
    await page.asked[0]!.answer(SILENT);
    expect(await moved).toMatchObject({ refused: 'next.alert_unanswered' });
    expect(page.shows()).toEqual(['96000 unsure']);
    // Nothing was saved, so the list says what it said before.
    page.read();
    expect(page.shows()).toEqual(['95000 watching']);

    page.state.listDead = false;
    const again = page.alerts.change(ID, { price: '96000' });
    page.state.rows = [row({ targetPrice: '96000' })];
    await page.asked[1]!.answer(SILENT);
    expect(await again).toMatchObject({ price: '96000', state: 'watching' });
    expect(page.shows()).toEqual(['96000 watching']);
  });

  // Catches: the late answer to the first of two drags that puts the alert back there, or two changes on their way at once, of which either can win (#19375).
  it('ends at the last price that was chosen, whatever the first answer says and however late it comes', async () => {
    for (const first of [undefined, FULL]) {
      const page = world();
      const answers = ['96000', '97000', '98000'].map((price) => page.alerts.change(ID, { price }));
      expect(page.shows()).toEqual(['98000 saving']);
      expect(page.asked).toHaveLength(1);
      await page.asked[0]!.answer(first);
      expect(page.shows()).toEqual(['98000 saving']);
      expect(page.asked.map(({ input }) => input.targetPrice)).toEqual(['96000', '98000']);
      await page.asked[1]!.answer();
      for (const one of await Promise.all(answers)) expect(one).toMatchObject({ price: '98000', state: 'watching' });
      expect(page.shows()).toEqual(['98000 watching']);
    }
  });

  // Catches: what one person chose is shown to, or sent for, the account that is open next (#19375).
  it('leaves with its account: nothing of it is shown or sent in the next one', async () => {
    const page = world();
    const answers = [page.alerts.change(ID, { price: '96000' }), page.alerts.change(ID, { price: '97000' })];
    const made = page.alerts.make({ market: 'BTC-PERP', price: '99000' });
    page.open('bob', [row({ id: '33333333-3333-4333-8333-333333333333', userId: 'bob', targetPrice: '80000' })]);
    expect(page.shows()).toEqual(['80000 watching']);
    for (const one of page.asked) await one.answer();
    expect(page.asked.map(({ path }) => path)).toEqual(['updateAlert', 'createAlert']);
    for (const one of await Promise.all([...answers, made])) expect(one).toHaveProperty('refused');
    expect(page.shows()).toEqual(['80000 watching']);
    page.open('ann', [row({ targetPrice: '96000' })]);
    expect(page.shows()).toEqual(['96000 watching']);
  });

  // Catches: an alert that is gone from the screen and can still ring, or one that comes back for a moment after it was taken away (#19375).
  it('says that it is being taken away until it is, after a change that is still on its way', async () => {
    const page = world();
    const moved = page.alerts.change(ID, { price: '96000' });
    const gone = page.alerts.remove(ID);
    expect(page.shows()).toEqual(['96000 leaving']);
    expect(page.asked).toHaveLength(1);
    await page.asked[0]!.answer();
    expect(await moved).toMatchObject({ price: '96000' });
    expect(page.shows()).toEqual(['96000 leaving']);
    await page.asked[1]!.answer();
    expect(await gone).toEqual({ done: true });
    expect(page.shows()).toEqual([]);
    page.read();
    expect(page.shows()).toEqual([]);

    const kept = world();
    const stays = kept.alerts.remove(ID);
    await kept.asked[0]!.answer(FULL);
    expect(await stays).toHaveProperty('refused');
    expect(kept.shows()).toEqual(['95000 watching']);
  });
});

describe('an earlier server read for price alerts', () => {
  function watching(rows = [row()]) {
    const user = plain<string | null>('ann');
    const kept = plain<Answer<AlertList>>({ value: listOf(rows), at: 1 });
    const prices = cell<Record<string, Pick<Quote, 'mark'>>>();
    const mark = (value: string) => prices.set({ is: 'known', at: Date.now(), value: { 'BTC-PERP': { mark: value } } });
    const refresh = vi.fn();
    const hints = earlierAlerts(kept, user, prices, refresh);
    const change = vi.fn();
    const leave = hints.watch(change);
    return { kept, user, prices, mark, refresh, hints, leave, change };
  }

  it('one shared read after the sweep, even on a choppy crossing, and no client-side change to what rang', () => {
    const { mark, change, hints, leave, refresh, kept } = watching();
    const last = hints.watch(change);
    mark('94000');
    mark('95000');
    mark('94999');
    mark('96000');
    leave();
    vi.advanceTimersByTime(3000);
    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledExactlyOnceWith('ann');
    expect(change).not.toHaveBeenCalled();
    expect(hints.read()).toBe(kept.read());
    mark('97000');
    vi.advanceTimersByTime(10000);
    expect(refresh).toHaveBeenCalledTimes(1);
    last();
  });

  it('a downward crossing counts from equality, with no hint from a stale or first price', () => {
    const { prices, mark, leave, refresh } = watching([row({ direction: 'below', condition: 'crossing_down' })]);
    mark('95100');
    prices.set({ is: 'old', at: 1, value: { 'BTC-PERP': { mark: '94000' } } });
    mark('94000');
    mark('95000');
    vi.advanceTimersByTime(5000);
    expect(refresh).not.toHaveBeenCalled();
    mark('94999.99');
    vi.advanceTimersByTime(5000);
    expect(refresh).toHaveBeenCalledExactlyOnceWith('ann');
    leave();
  });

  it.each(['pause', 'switch', 'leave'])('drops the request on %s', (why) => {
    const { kept, user, mark, refresh, leave } = watching();
    mark('90000');
    mark('95000');
    if (why === 'switch') {
      user.set('ben');
      user.set('ann');
    }
    if (why === 'pause') kept.set({ value: listOf([row({ status: 'stopped' })]), at: 2 });
    if (why === 'leave') leave();
    vi.advanceTimersByTime(5000);
    expect(refresh).not.toHaveBeenCalled();
    if (why !== 'leave') leave();
  });
});

describe('an alert that follows a condition', () => {
  const RSI: Watch = {
    what: { is: 'study', id: 'rsi', set: [14], line: 0 },
    way: 'below',
    than: { is: 'level', value: '30' },
    frame: '1h',
    on: 'close',
  };
  const on = { watch: RSI, says: 'RSI 14 below 30' };

  // Catches: a condition sent as a price alert, one shown as watching before the answer, or two for two presses.
  it('is asked for once with its condition, and shown with its words', async () => {
    const { alerts, asked } = world([]);
    const [one, two] = [alerts.make({ market: 'BTC-PERP', price: '1', on }), alerts.make({ market: 'BTC-PERP', price: '1', on })];
    const listed = () => {
      const now = alerts.read();
      return 'value' in now ? now.value.list.map((a) => [a.on?.says, a.state, a.way]) : [];
    };
    expect(listed()).toEqual([['RSI 14 below 30', 'saving', 'down']]);
    expect(asked.map(({ path, input }) => [path, input.symbol, input.watch])).toEqual([['createWatch', 'BTC-PERP', RSI]]);
    await asked[0]!.answer({
      ok: true,
      data: { alert: row({ kind: 'watch', watch: RSI, says: 'RSI 14 below 30', targetPrice: '90000' }) },
    });
    expect(await one).toEqual(await two);
    expect(listed()).toEqual([['RSI 14 below 30', 'watching', 'down']]);
    expect(alerts.look({ market: 'BTC-PERP', price: '1', on }).problem).toBe('You have this alert already.');
  });

  // Catches: a condition overwritten by a price, or one that rang and can't be turned on again.
  it('changes its condition and nothing else, also after it rang', async () => {
    const { alerts, asked } = world([
      row({ kind: 'watch', watch: RSI, says: 'RSI 14 below 30', targetPrice: '90000', status: 'fired', firedAt: T0 }),
    ]);
    expect(await alerts.change(ID, { price: '95000' })).toMatchObject({ refused: 'next.alert_not_possible' });
    const again = alerts.change(ID, { on });
    expect(asked.map(({ input }) => input)).toEqual([{ id: ID, watch: RSI }]);
    await asked[0]!.answer({
      ok: true,
      data: { alert: row({ kind: 'watch', watch: RSI, says: 'RSI 14 below 30', targetPrice: '90000' }) },
    });
    expect(await again).toMatchObject({ state: 'watching' });
  });
});
