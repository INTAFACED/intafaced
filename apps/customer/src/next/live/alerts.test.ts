import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AlertWay } from '../../features/notifications/screen/alert-ways';
import type { AlertCondition, AlertList, AlertTrigger, PriceAlert } from '../../features/notifications/screen/notify-api';
import type { Market } from '../plug';
import type { AlertAsk } from '../plug/markets';
import { createAlerts } from './alerts';
import { cell } from './cell';
import type { Answer, Store } from './store';

const T0 = Date.parse('2026-12-20T10:00:00.000Z');
const DAY = 86_400_000;
const BTC = 'BTC-PERP';
const markets: Market[] = [
  {
    id: BTC,
    base: 'BTC',
    quote: 'USDC',
    name: 'Bitcoin',
    kind: 'perp',
    group: 'crypto',
    open: true,
    closed: null,
    maxLeverage: 40,
    sizeStep: '0.00001',
    priceStep: () => '1',
    minValue: '10',
  },
];
const iso = (ms: number) => new Date(ms).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${`${n}`.padStart(12, '0')}`;
const above = (one: AlertCondition) => one === 'greater_than' || one === 'crossing_up';

/** Our service: it keeps alerts, tells them apart as the real one does, and rings when the price is moved. */
function world(price = '46000') {
  const state = {
    user: 'u1' as string | null,
    rows: [] as PriceAlert[],
    rang: [] as AlertTrigger[],
    dark: false,
    /** Paths that get no answer. `late`: the service did it all the same. */
    dead: new Set<string>(),
    late: false,
    turns: null as string | null,
    max: 3 as number | null,
    limits: { expiryDays: 30 as number | null, textLength: 50 as number | null, frequencies: ['once', 'every_crossing'] },
    ways: [
      { channel: 'email', facts: { ready: true, muted: false, target: { verified: true } }, wanted: false },
      { channel: 'push', facts: { ready: true, muted: true, target: { verified: true } }, wanted: true },
      { channel: 'sms', facts: { ready: true, muted: false, target: { verified: true } }, wanted: true },
    ] as AlertWay[],
    permission: 'granted' as 'granted' | 'denied' | 'default' | 'unsupported',
    asked: [] as string[],
  };
  let made = 0;
  const put = (id: string, to: Partial<PriceAlert>): PriceAlert => {
    state.rows = state.rows.map((row) => (row.id === id ? { ...row, ...to, updatedAt: iso(Date.now()) } : row));
    return state.rows.find((row) => row.id === id)!;
  };
  function answer(path: string, input: never): unknown {
    const { id } = input as { id: string };
    const row = state.rows.find((one) => one.id === id);
    const gone = { ok: false, reason: 'not_mounted', status: 404, message: 'alert.not_found' };
    switch (path) {
      case 'alerts':
        return {
          ok: true,
          data: { items: state.rows, evaluation: { markSource: state.dark ? 'dark' : 'live', canFire: !state.dark, code: null } },
        };
      case 'createAlert': {
        const { market, kind: _kind, ...rest } = input as PriceAlert & { market: { kind: 'venue'; symbol: string } };
        const alert: PriceAlert = {
          ...rest,
          id: uuid((made += 1)),
          userId: 'u1',
          kind: 'price',
          marketId: market.symbol,
          market,
          status: 'active',
          firedAt: null,
          createdAt: iso(Date.now() + made),
          checkedAt: iso(Date.now()),
        };
        state.rows = [alert, ...state.rows];
        return { ok: true, data: { alert, evaluation: { markSource: 'live', canFire: true, code: null } } };
      }
      case 'updateAlert': {
        if (!row) return gone;
        const { id: _id, ...edit } = input as Partial<PriceAlert>;
        const condition = edit.condition ?? row.condition!;
        const over = row.status === 'fired' || row.status === 'expired';
        const until = edit.expiresAt === undefined ? row.expiresAt : edit.expiresAt;
        if (over && until && Date.parse(until) <= Date.now())
          return { ok: false, reason: 'error', status: 400, message: 'alert.expiry_in_past' };
        const direction = condition === 'crossing' ? row.direction : above(condition) ? 'above' : 'below';
        return {
          ok: true,
          data: { alert: put(id, { ...edit, condition, direction, ...(over ? { status: 'active', firedAt: null } : {}) }) },
        };
      }
      case 'setAlertActive': {
        if (!row) return gone;
        const { active } = input as { active: boolean };
        return { ok: true, data: { changed: true, alert: put(id, { status: active ? 'active' : 'stopped', stopReason: null }) } };
      }
      case 'deleteAlert':
        state.rows = state.rows.filter((one) => one.id !== id);
        return { ok: true, data: { deleted: Boolean(row) } };
      case 'setMute':
        state.ways = state.ways.map((one) => (one.channel === 'push' ? { ...one, facts: { ...one.facts, muted: false } } : one));
        return { ok: true, data: [{ channel: 'push', muted: false }] };
      default: {
        const { channel, enabled } = input as { channel: string; enabled: boolean };
        state.ways = state.ways.map((one) => (one.channel === channel ? { ...one, wanted: enabled } : one));
        return { ok: true, data: { rows: [{ category: 'price_alerts', channel, enabled }], locked: false } };
      }
    }
  }
  const api = {
    call: async (record: { path: string }, input: never) => {
      const path = record.path.replace(/^\w+\./, '');
      state.asked.push(path);
      if (state.turns && path !== 'alerts') return { ok: false, reason: 'error', status: 412, message: state.turns };
      if (state.dead.has(path)) {
        if (state.late) answer(path, input);
        return { ok: false, reason: path === 'alerts' ? 'unreachable' : 'uncertain', message: 'cut' };
      }
      return answer(path, input);
    },
  };
  const watchers = new Set<() => void>();
  const store = <T>(value: () => T): Store<Answer<T>> => {
    let now: Answer<T> = { value: value(), at: 1 };
    watchers.add(() => (now = { value: value(), at: 1 }));
    return { read: () => now, watch: () => () => undefined };
  };
  const look = () => watchers.forEach((again) => again());
  const mark = cell({ is: 'known', value: { mark: price }, at: 1 } as never);
  const alerts = createAlerts({
    api: () => api as never,
    userId: { read: () => state.user, watch: () => () => undefined },
    kept: store(
      () => ({ items: state.rows, evaluation: { markSource: state.dark ? 'dark' : 'live', canFire: true, code: null } }) as AlertList,
    ),
    rang: store(() => state.rang),
    quota: store(
      () => ({ kind: 'price', used: state.rows.length, max: state.max, burst: null, maxConditions: 3, limits: state.limits }) as never,
    ),
    ways: store(() => state.ways),
    again: look,
    markets: cell<readonly Market[]>({ is: 'known', value: markets, at: 1 }),
    quote: () => mark as never,
    permission: () => state.permission,
  });
  const now = () => {
    look();
    const all = alerts.read();
    return 'value' in all ? all.value : all.is;
  };
  const first = () => {
    const all = now();
    if (typeof all === 'string') throw new Error(all);
    return all.list[0]!;
  };
  const priceTo = (to: string) => mark.set({ is: 'known', value: { mark: to }, at: Date.now() } as never);
  const ring = (id: string, at: string) => {
    put(id, { status: 'fired', firedAt: iso(Date.now()), lastFiredAt: iso(Date.now()) });
    state.rang = [{ alertId: id, seq: 1, marketId: BTC, markPrice: at, firedAt: iso(Date.now()) } as AlertTrigger, ...state.rang];
  };
  return { state, alerts, now, first, look, priceTo, put, ring, mark };
}
const at = (price: string, over: Partial<AlertAsk> = {}): AlertAsk => ({ market: BTC, price, ...over });

beforeEach(() => void vi.useFakeTimers({ now: T0 }));

describe('setting a price alert', () => {
  it('says which way it rings and how far that is, on the market’s own step', () => {
    const { alerts } = world();
    // 48,300 is 2,300 above 46,000, and 2,300 / 46,000 = 0.05
    expect(alerts.look(at('48300'))).toEqual({ way: 'up', away: '0.05', problem: null });
    expect(alerts.look(at('43700.4'))).toEqual({ way: 'down', away: '0.05', problem: null });
    expect(alerts.look(at('46000.2')).problem).toBe('The price is there now.');
  });

  it('keeps it with our service as it was saved, once for two presses, and not twice', async () => {
    const w = world();
    const [one, two] = await Promise.all([
      w.alerts.make(at('48300.3', { note: ' sell here ' })),
      w.alerts.make(at('48300.3', { note: ' sell here ' })),
    ]);
    expect(one).toEqual(two);
    expect(one).toMatchObject({
      market: BTC,
      price: '48300',
      way: 'up',
      note: 'sell here',
      again: false,
      until: null,
      state: 'watching',
      rang: null,
    });
    expect(w.state.rows).toHaveLength(1);
    expect(w.state.rows[0]).toMatchObject({ condition: 'greater_than', direction: 'above', market: { kind: 'venue', symbol: BTC } });
    expect(await w.alerts.make(at('48300', { note: 'sell here' }))).toMatchObject({
      refused: 'next.alert_not_possible',
      words: 'You have this alert already.',
    });
    await w.alerts.make(at('44000', { again: true, until: T0 + 2 * DAY }));
    expect(w.state.rows[0]).toMatchObject({ condition: 'crossing_down', frequency: 'every_crossing', expiresAt: iso(T0 + 2 * DAY) });
    expect(w.now()).toMatchObject({ watched: 'always', room: 1, list: [{ way: 'down', again: true }, { way: 'up' }] });
  });

  // Catches: an alert set without knowing from which side the price comes, which rings at once or never.
  it.each([
    [at('0'), 'Enter a price above zero.'],
    [at('abc'), 'Enter a price above zero.'],
    [{ ...at('1'), market: 'NO-PERP' }, 'Choose a market that is listed.'],
    [at('48000', { on: { what: 'move', level: '0.05' } }), 'An alert listens to a price here, and to nothing else.'],
    [at('48000', { until: T0 }), 'Choose a day that is still ahead.'],
    [at('48000', { until: T0 + 31 * DAY }), 'An alert is watched for 30 days at most.'],
    [at('48000', { note: 'x'.repeat(51) }), 'A note has at most 50 letters.'],
  ])('refuses in words: %j', async (ask, words) => {
    const w = world();
    expect(w.alerts.look(ask).problem).toBe(words);
    expect(await w.alerts.make(ask)).toMatchObject({ words });
    expect(w.state.rows).toEqual([]);
  });

  it('refuses without a fresh price, without an account, and when there is no room', async () => {
    const w = world();
    w.mark.set({ is: 'old', value: { mark: '46000' }, at: 1 } as never);
    expect(await w.alerts.make(at('48000'))).toMatchObject({ refused: 'next.alert_not_possible' });
    w.priceTo('46001');
    w.state.max = 0;
    w.look();
    expect(await w.alerts.make(at('48000'))).toMatchObject({ words: 'You have as many alerts as you may have. Remove one first.' });
    w.state.limits.frequencies = ['once'];
    w.state.max = null;
    w.look();
    expect(await w.alerts.make(at('48000', { again: true }))).toMatchObject({ words: 'An alert rings once here.' });
    w.state.turns = 'alert.quota_reached';
    expect(await w.alerts.make(at('48000'))).toMatchObject({ refused: 'next.alert_many' });
    w.state.user = null;
    expect(await w.alerts.make(at('48000'))).toMatchObject({ refused: 'next.alert_sign_in' });
    expect(w.alerts.read()).toEqual({ is: 'unknown', why: 'Sign in to see your alerts.' });
    expect(w.state.rows).toEqual([]);
  });

  // Catches: "not saved" said about an alert that stands, or "saved" about one that doesn't.
  it('reads the list again when no answer came, and says what is there', async () => {
    const w = world();
    w.state.dead.add('createAlert');
    w.state.late = true;
    expect(await w.alerts.make(at('48000'))).toMatchObject({ price: '48000', state: 'watching' });
    w.state.late = false;
    expect(await w.alerts.make(at('49000'))).toMatchObject({
      refused: 'next.alert_unanswered',
      words: 'No answer came, and nothing has changed. Try again.',
    });
    w.state.dead.add('alerts');
    expect(await w.alerts.make(at('49000'))).toMatchObject({
      words: 'No answer came, and the list can’t be read. Look at your alerts before you try again.',
    });
    const { id } = w.first();
    w.state.dead = new Set(['updateAlert', 'setAlertActive', 'deleteAlert']);
    expect(await w.alerts.change(id, { price: '47000' })).toHaveProperty('refused');
    expect(await w.alerts.pause(id, true)).toHaveProperty('refused');
    expect(await w.alerts.remove(id)).toHaveProperty('refused');
    w.state.late = true;
    expect(await w.alerts.change(id, { price: '47000' })).toMatchObject({ price: '47000' });
    expect(await w.alerts.pause(id, true)).toEqual({ done: true });
    expect(await w.alerts.remove(id)).toEqual({ done: true });
  });
});

describe('an alert that stands', () => {
  // Catches: a line dragged to the other side of the price that rings at once, because it still listens for the old side.
  it('listens from the side the price is on when it gets another price', async () => {
    const w = world();
    const made = await w.alerts.make(at('48000'));
    const id = 'id' in made ? made.id : '';
    expect(await w.alerts.change(id, { price: '44000' })).toMatchObject({ price: '44000', way: 'down' });
    expect(w.state.rows[0]).toMatchObject({ condition: 'less_than', direction: 'below' });
    expect(await w.alerts.change(id, { price: '46000' })).toMatchObject({ words: 'The price is there now.' });
    expect(await w.alerts.change(id, { again: true, note: 'x', until: T0 + DAY })).toMatchObject({
      again: true,
      note: 'x',
      until: T0 + DAY,
    });
    expect(w.state.rows[0]).toMatchObject({ condition: 'crossing_down', frequency: 'every_crossing' });
    expect(await w.alerts.change(id, { again: false, note: null, until: null })).toMatchObject({ again: false, note: null, until: null });
    // one that was set elsewhere to ring both ways keeps doing so, and says the way from here
    w.put(id, { condition: 'crossing', frequency: 'every_crossing' });
    w.look();
    expect(await w.alerts.change(id, { price: '47000' })).toMatchObject({ way: 'up' });
    expect(w.state.rows[0]).toMatchObject({ condition: 'crossing' });
    w.priceTo('47500');
    expect(w.first()).toMatchObject({ way: 'down' });
  });

  // Catches: an alert that rang switched on again by a changed note, which then rings at once.
  it('is turned on again by another price once it rang, and by nothing less', async () => {
    const w = world();
    await w.alerts.make(at('48000', { until: T0 + DAY }));
    const { id } = w.first();
    w.priceTo('48100');
    w.ring(id, '48050');
    expect(w.first()).toMatchObject({ state: 'rang', rang: { at: T0, price: '48050' } });
    expect(await w.alerts.change(id, { note: 'again' })).toMatchObject({ refused: 'next.alert_over' });
    vi.setSystemTime(T0 + 2 * DAY);
    w.put(id, { checkedAt: iso(T0 + 2 * DAY) });
    w.look();
    // its last day has passed too, and it gets no new one by itself
    expect(await w.alerts.change(id, { price: '49000' })).toMatchObject({ state: 'watching', way: 'up', until: null });
  });

  // Catches: an alert that can't ring shown as one that watches.
  it('says that it can’t ring while nobody looks at the price', async () => {
    const w = world();
    await w.alerts.make(at('48000'));
    expect(w.first()).toMatchObject({ state: 'watching', why: null });
    w.state.dark = true;
    expect(w.first()).toMatchObject({ state: 'blind', why: 'Nobody can read the price right now, so it can’t ring.' });
    w.state.dark = false;
    vi.setSystemTime(T0 + 3 * 60_000);
    expect(w.first()).toMatchObject({ state: 'blind' });
    const { id } = w.first();
    w.put(id, { checkedAt: iso(Date.now()), status: 'stopped', stopReason: 'burst' });
    expect(w.first()).toMatchObject({ state: 'stopped', why: 'It rang too often in a short time, so it was paused.' });
    w.look();
    expect(await w.alerts.pause(id, false)).toEqual({ done: true });
    expect(await w.alerts.pause(id, true)).toEqual({ done: true });
    expect(w.first()).toMatchObject({ state: 'paused', why: null });
    expect(await w.alerts.remove(id)).toEqual({ done: true });
    expect(await w.alerts.remove(id)).toEqual({ done: true });
    expect(await w.alerts.change(id, { price: '1' })).toMatchObject({ refused: 'next.alert_gone' });
  });

  it('leaves out what isn’t a price alert of a market here', async () => {
    const w = world();
    await w.alerts.make(at('48000'));
    const [row] = w.state.rows;
    w.state.rows = [
      row!,
      { ...row!, id: uuid(7), wait: { sentence: 'buy' } as never },
      { ...row!, id: uuid(8), market: { kind: 'ours', marketId: 'x' } },
      { ...row!, id: uuid(9), kind: 'funding' },
      { ...row!, id: uuid(10), status: 'cancelled' },
    ];
    expect(w.now()).toMatchObject({ list: [{ id: row!.id }] });
  });
});

describe('how an alert reaches a person', () => {
  const read = ({ alerts, look }: ReturnType<typeof world>) => {
    look();
    const all = alerts.ways.read();
    return 'value' in all ? all.value.map(({ id, state }) => `${id} ${state}`) : all.is;
  };
  it('says the state of each way, and switches them', async () => {
    const w = world();
    expect(read(w)).toEqual(['here on', 'email off', 'push off']);
    expect(await w.alerts.turn('email', true)).toEqual({ done: true });
    // muted silences all messages on the device, so that ends first
    expect(await w.alerts.turn('push', true)).toEqual({ done: true });
    expect(w.state.asked).toEqual(['setCategoryPref', 'setMute', 'setCategoryPref']);
    expect(read(w)).toEqual(['here on', 'email on', 'push on']);
    expect(await w.alerts.turn('push', false)).toEqual({ done: true });
    expect(w.state.ways[1]).toMatchObject({ wanted: false, facts: { muted: false } });
    expect(await w.alerts.turn('here', false)).toMatchObject({ refused: 'next.alert_here' });
  });

  it('asks first for what a person has to allow or confirm, and says when a way is down', async () => {
    const w = world();
    w.state.permission = 'denied';
    w.state.ways = w.state.ways.map((one) =>
      one.channel === 'email' ? { ...one, facts: { ...one.facts, target: { verified: false } } } : one,
    );
    expect(read(w)).toEqual(['here on', 'email ask', 'push ask']);
    expect(await w.alerts.turn('push', true)).toMatchObject({ words: 'This browser blocks our messages. Allow them in its own settings.' });
    expect(await w.alerts.turn('email', true)).toMatchObject({ words: 'Confirm your email address in your settings first.' });
    w.state.permission = 'unsupported';
    w.state.ways = w.state.ways.map((one) => ({ ...one, facts: { ...one.facts, ready: false } }));
    expect(read(w)).toEqual(['here on', 'email down', 'push down']);
    expect(w.state.asked).toEqual([]);
  });
});
