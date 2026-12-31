// @vitest-environment happy-dom
/**
 * Our services go away and come back while somebody has the desk open (intafaced#21106). All they have stands again as of now by itself, and until then
 * nothing of before says that it is of now.
 */
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { services, session, type Away, type Part } from './outage.testkit';

const WITHIN_S = 15;

interface Case {
  readonly how: Away;
  readonly seconds: number;
  /** The page is out of sight from before they go until after they came back. */
  readonly behind?: true;
  /** The live line that brings the prices is there too. */
  readonly line?: true;
  /** The ones that need this much longer to come back than the others. */
  readonly later?: { readonly parts: readonly Part[]; readonly seconds: number };
  /** So long after it is back the service still says that its exchange isn't there. */
  readonly unready?: number;
  /** The sign-in ends while they are away. */
  readonly expires?: true;
}
// `silent` is the hard one: what was asked before they came back is never answered, and each such call used to hold the next one up.
const cases: Case[] = [
  ...[10, 60, 300].flatMap((seconds): Case[] => [
    { how: 'silent', seconds },
    { how: 'silent', seconds, behind: true },
  ]),
  { how: 'refused', seconds: 300, line: true },
  { how: 'door', seconds: 60, unready: 20 },
  { how: 'silent', seconds: 300, expires: true },
  { how: 'silent', seconds: 60, later: { parts: ['trade'], seconds: 23 } },
];

let hidden = false;
const show = (visible: boolean) => {
  hidden = !visible;
  document.dispatchEvent(new Event('visibilitychange'));
};
const ends: (() => void)[] = [];
// The first time the app's code is loaded takes half a minute on a busy machine, which is no part of what is measured here.
beforeAll(async () => void (await Promise.all([import('./money'), import('./account'), import('./market')])), 180_000);
beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  sessionStorage.clear();
  vi.useFakeTimers({ now: Date.parse('2026-12-31T06:00:00Z') });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
});
afterEach(() => {
  for (const end of ends.splice(0)) end();
  hidden = false;
  Reflect.deleteProperty(document, 'visibilityState');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const named = (one: Case) => [JSON.stringify(one).replace(/[{}"]/g, ''), one] as const;
it.each(cases.map(named))(
  'what somebody has is of now again within 15 seconds: %s',
  async (_, { how, seconds, behind, line = false, later, unready = 0, expires }) => {
    const ours = services();
    ours.begin(line);
    const { pageSession } = await import('../../features/session/page-session');
    const { keptHere } = await import('../../shared/kept-here');
    keptHere.set('venue-reads-through-us', '1');
    const account = await import('./account');
    const { drawnAccount } = await import('./money');
    const { quote } = await import('./market');
    const { venueStatus } = await import('./services');
    pageSession.commit(expires ? session('TEST', new Date(Date.now() + 130_000).toISOString()) : session());

    const shown = {
      account: account.account,
      total: drawnAccount,
      positions: account.positions,
      orders: account.orders,
      price: quote(ours.market),
    };
    for (const one of [...Object.values(shown), venueStatus]) ends.push(one.watch(() => undefined));
    const now = () => ({
      account: shown.account.read(),
      total: shown.total.read(),
      positions: shown.positions.read(),
      orders: shown.orders.read(),
      price: shown.price.read(),
    });
    /** What is said to be of now, in the words of the services. */
    const figures = () => {
      const { account: own, total, positions, orders, price } = now();
      return {
        account: own.is === 'known' ? own.value.equity : own.is,
        total: total.is === 'known' ? total.value.everything : total.is,
        positions: positions.is === 'known' ? positions.value[0]?.size : positions.is,
        orders: orders.is === 'known' ? orders.value[0]?.id : orders.is,
        price: price.is === 'known' ? price.value.mark : price.is,
        trades: venueStatus.read().up !== null,
      };
    };
    await vi.advanceTimersByTimeAsync(40_000);
    expect(figures()).toEqual({ account: '1000', total: '1050', positions: '1', orders: 'a', price: '100', trades: true });

    if (behind) show(false);
    ours.goes(how);
    const gone = Date.now();
    await vi.advanceTimersByTimeAsync(seconds * 1_000);
    // whoever looks now sees from when it is
    for (const [name, one] of Object.entries(now())) {
      if (!('value' in one)) continue;
      expect(one.at, name).toBeLessThanOrEqual(gone);
      if (!behind && seconds > 30) expect(one.is, name).toBe('old');
    }

    if (later) {
      ours.comesBack((['trade', 'protocol', 'bank', 'identity'] as const).filter((part) => !later.parts.includes(part)));
      await vi.advanceTimersByTimeAsync(later.seconds * 1_000);
    }
    ours.now.available = unready === 0;
    if (expires) ours.endsSignIns();
    ours.comesBack();
    await vi.advanceTimersByTimeAsync(unready * 1_000);
    ours.now.available = true;
    if (behind) {
      await vi.advanceTimersByTimeAsync(20_000);
      show(true);
    }
    await vi.advanceTimersByTimeAsync(WITHIN_S * 1_000);
    expect(figures()).toEqual({ account: '900', total: '960', positions: '2', orders: 'b', price: '110', trades: true });
  },
  30_000,
);

// Catches: the balance is back, and whoever moves money is still told that their safe money can't be checked.
it.each([10, 60, 300])(
  'safe money is read again within 15 seconds after %i seconds of silence',
  async (seconds) => {
    const ours = services();
    ours.begin(false);
    const { pageSession } = await import('../../features/session/page-session');
    const { safeMoneyReading } = await import('./lines/safe/reading');
    const me = session();
    pageSession.commit(me);
    const safe = safeMoneyReading(me.userId);
    ends.push(safe.watch(() => undefined));
    await vi.advanceTimersByTimeAsync(40_000);
    expect(safe.read()).toMatchObject({ failure: null, data: { version: 1 } });
    ours.goes('silent');
    await vi.advanceTimersByTimeAsync(seconds * 1_000);
    ours.comesBack();
    await vi.advanceTimersByTimeAsync(WITHIN_S * 1_000);
    expect(safe.read()).toMatchObject({ failure: null, data: { version: 2 } });
  },
  30_000,
);

// Catches: a machine that has too much to do is asked everything twice for being slow, and gets slower (three to nine times the calls).
it.each([3, 7])(
  'services that need %i seconds for an answer are asked no more often than quick ones',
  async (seconds) => {
    const ours = services();
    ours.begin(false);
    const { pageSession } = await import('../../features/session/page-session');
    const { keptHere } = await import('../../shared/kept-here');
    keptHere.set('venue-reads-through-us', '1');
    const account = await import('./account');
    const { drawnAccount } = await import('./money');
    pageSession.commit(session());
    for (const one of [account.account, account.positions, account.orders, drawnAccount]) ends.push(one.watch(() => undefined));
    await vi.advanceTimersByTimeAsync(40_000);
    const inAMinute = async () => {
      ours.sent.length = 0;
      await vi.advanceTimersByTimeAsync(60_000);
      return ours.sent.length;
    };
    const quick = await inAMinute();
    expect(quick).toBeGreaterThan(10);
    ours.busy.ms = seconds * 1_000;
    expect(await inAMinute()).toBeLessThanOrEqual(quick);
    expect(await inAMinute()).toBeLessThanOrEqual(quick);
    expect(account.account.read().is).toBe('known');
  },
  30_000,
);
