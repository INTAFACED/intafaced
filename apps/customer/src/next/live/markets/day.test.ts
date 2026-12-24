import { describe, expect, it } from 'vitest';
import type { Account, Fill, Hold, Holding, Known, MarketId, Past, Position, Quote, Who } from '../../plug';
import type { Alert, Alerts, Asset } from '../../plug/markets';
import type { Wait } from '../../plug/waits';
import { cell } from '../cell';
import { createAway } from './away';
import { createTodo } from './todo';

const START = Date.UTC(2026, 11, 24, 9);
const HOUR = 3_600_000;
const known = <T>(value: T, at = START): Known<T> => ({ is: 'known', value, at });
/** As much of a thing as the code under test reads. */
const partial = <T>(one: Partial<T>): T => one as T;
const user = (id: string | null) => ({ read: () => id, watch: () => () => undefined });

describe('since a person last looked', () => {
  const asset = (id: string) => partial<Asset>({ id, symbol: id, main: `${id}-PERP`, markets: [`${id}-PERP`, `${id}-USDC`] });
  const marks = (btc: string, eth: string): Record<MarketId, Quote> => ({
    'BTC-PERP': partial<Quote>({ mark: btc }),
    'ETH-PERP': partial<Quote>({ mark: eth }),
  });
  const rang = {
    id: 'a1',
    market: 'BTC-PERP',
    price: '105000',
    way: 'up',
    note: null,
    rang: { at: START + HOUR, price: '105010' },
  } as Alert;

  /** One browser with its shelf, and a page of it. */
  function browser() {
    const shelf = new Map<string, string>();
    let now = START;
    const page = () => {
      let hidden = false;
      const quotes = cell<Record<MarketId, Quote>>(known(marks('99000', '4000')));
      const alerts = cell<Alerts>(known({ list: [], watched: 'always', room: null }));
      const told = new Set<() => void>();
      const made = createAway({
        userId: user('u1'),
        assets: cell<readonly Asset[]>(known([asset('BTC'), asset('ETH')])),
        quotes,
        alerts,
        theirs: () => ['BTC-PERP', 'ETH-USDC'],
        now: () => now,
        page: {
          hidden: () => hidden,
          watch: (tell) => {
            told.add(tell);
            return () => void told.delete(tell);
          },
        },
        shelf: { getItem: (key) => shelf.get(key) ?? null, setItem: (key, value) => void shelf.set(key, value) },
      });
      const turn = (to: boolean) => {
        hidden = to;
        for (const tell of told) tell();
      };
      return { ...made, quotes, alerts, turn };
    };
    return { page, later: (ms: number) => (now += ms), now: () => now };
  }

  // Catches: the prices of now written over the ones the person left with, so that nothing ever changed; and "nothing rang" while nobody could look.
  it('says what became of their coins, and only when they were gone', () => {
    const { page, later, now } = browser();
    const one = page();
    const stop = one.start();
    expect(one.away.read()).toMatchObject({ is: 'known', value: null });
    one.turn(true);
    later(10 * 60_000);
    one.quotes.set(known(marks('100000', '4000'), now()));
    one.turn(false);
    expect(one.away.read()).toMatchObject({ value: null });

    one.turn(true);
    const left = now();
    later(3 * HOUR);
    // the exchange doesn't answer in the moment they come back: what they saw stays, and is not written over
    one.quotes.set({ is: 'unknown', why: 'The prices could not be read.' });
    one.turn(false);
    expect(one.away.read()).toEqual({ is: 'unknown', why: 'The prices could not be read.' });
    one.quotes.set(known(marks('103100', '3600'), now()));
    one.alerts.set({ is: 'unknown', why: 'no' });
    expect(one.away.read()).toMatchObject({
      value: {
        since: left,
        moved: [
          { asset: { id: 'ETH' }, from: '4000', change: '-0.1' },
          { asset: { id: 'BTC' }, from: '100000', change: '0.031' },
        ],
        told: [],
        unread: ['told'],
      },
    });
    one.alerts.set(known({ list: [rang], watched: 'always', room: null }));
    expect(one.away.read()).toMatchObject({ value: { told: [{ title: 'BTC rose to $105,000', at: START + HOUR }] } });
    stop();
  });

  // Catches: "you were gone" in one tab for somebody who sat in another one all the time.
  it('counts what the other tabs saw', () => {
    const { page, later } = browser();
    const [one, other] = [page(), page()];
    const stops = [one.start(), other.start()];
    one.turn(true);
    later(3 * HOUR);
    other.quotes.set(known(marks('101000', '4000'), START + 3 * HOUR));
    other.turn(false);
    later(60_000);
    one.turn(false);
    expect(one.away.read()).toMatchObject({ value: null });
    for (const stop of stops) stop();
  });
});

describe('what waits for a person', () => {
  function steps(who: string | null = 'u1') {
    const reads = {
      userId: user(who),
      who: cell<Who>(known({ as: who === null ? 'visitor' : 'person', name: null, blocked: null })),
      bare: { read: () => false, watch: () => () => undefined },
      account: cell<Account>(known({ equity: '0' } as Account)),
      holdings: cell<readonly Holding[]>(known([])),
      positions: cell<readonly Position[]>(known([])),
      fills: cell<readonly Fill[]>(known([])),
      past: cell<readonly Past[]>(known([])),
      alerts: cell<Alerts>(known({ list: [], watched: 'always', room: null })),
      holds: cell<readonly Hold[]>(known([])),
      waits: cell<readonly Wait[]>(known([])),
    };
    const todo = createTodo(reads);
    const states = () => {
      const now = todo.read();
      return 'value' in now ? Object.fromEntries(now.value.map((one) => [one.id, one.state])) : now;
    };
    return { reads, states };
  }

  // Catches: "Add money" said to somebody whose money simply couldn't be read, and an unconfirmed order hidden behind a slow read.
  it('never calls a step open without having looked, and shows what is urgent at once', () => {
    const { reads, states } = steps();
    expect(states()).toEqual({ money: 'open', trade: 'open', alert: 'open' });
    reads.account.set({ is: 'unknown', why: 'no answer' });
    expect(states()).toMatchObject({ money: 'unknown' });
    reads.holdings.set(known([{ asset: 'USDC', amount: '0.000001' } as Holding]));
    expect(states()).toMatchObject({ money: 'done' });
    const visitor = steps(null);
    expect(visitor.states()).toEqual({ is: 'unknown', why: 'Sign in to see it.' });
    // somebody who is signed in, in the moment the page opens
    visitor.reads.who.set({ is: 'loading' });
    expect(visitor.states()).toEqual({ is: 'loading' });

    const slow = steps();
    slow.reads.positions.set({ is: 'loading' });
    expect(slow.states()).toEqual({ is: 'loading' });
    slow.reads.holds.set(known([{ market: 'BTC-PERP', since: START, words: 'No answer came.' }]));
    expect(slow.states()).toEqual({ 'hold:BTC-PERP': 'open' });
    slow.reads.past.set(known([{ ended: 'filled' } as Past]));
    expect(slow.states()).toEqual({ 'hold:BTC-PERP': 'open', money: 'open', trade: 'done', alert: 'open' });
  });
});
