// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pageSession, signOut } from '../../features/session/page-session';
import { reloadVenueReads } from '../../features/trade/venue/shared-read';
import { read, userId } from './services';
import { ahead, derive, perKey, type Store } from './store';

type Row = { readonly id: string; readonly of: string };
type Said = { value: readonly Row[]; asOf: string };
const rows = (of: string, many: number): Row[] => Array.from({ length: many }, (_, i) => ({ id: `${of}-${i}`, of }));
const signIn = (id: string) =>
  pageSession.commit({ userId: id, accessToken: `TEST-${id}`, expiresAt: '2099-01-01T00:00:00.000Z' } as Parameters<
    typeof pageSession.commit
  >[0]);
/** Keeps the page busy, as months of trades do. */
const busy = (ms: number) => {
  const until = performance.now() + ms;
  while (performance.now() < until);
};
/** The next moment in which the page does something. */
const soon = () => vi.advanceTimersToNextTimerAsync();
const quiet = () => vi.advanceTimersByTimeAsync(400);

/** A list whose answers come when the test says so. */
function list(key: string) {
  const waits: ((said: Said | null) => void)[] = [];
  const one = read<Said>(
    key,
    () =>
      new Promise((done) =>
        waits.push((said) =>
          done(said ? { ok: true, data: said } : { ok: false, reason: 'error', status: 503, code: 'x', message: 'No answer.' }),
        ),
      ),
    600_000,
  );
  return {
    one,
    /** The next answer. Null: it failed. */
    async says(value: readonly Row[] | null) {
      if (waits.length === 0) reloadVenueReads(key);
      for (let k = 0; k < 50 && waits.length === 0; k += 1) await Promise.resolve();
      waits.shift()!(value && { value, asOf: new Date().toISOString() });
      await Promise.resolve();
    },
  };
}
const of = (one: Store<{ data: Said | null }>) => one.read().data?.value ?? [];

const offs: (() => void)[] = [];
const hears = <T>(one: Store<T>, seen: (now: T) => void) => offs.push(one.watch(() => seen(one.read())));
// how long a step took is measured for real, so only the waits are the test's own
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});
afterEach(async () => {
  for (const off of offs.splice(0)) off();
  await quiet();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Three sums that take long, each made from the one before, as the page of everything somebody did is. */
function page(from: (get: <U>(one: Store<U>) => U) => readonly Row[]) {
  const work: string[] = [];
  const step = (name: string, below: Store<readonly Row[]> | null) =>
    ahead(
      derive((get) => {
        const now = below ? get(below) : from(get);
        work.push(`${name} ${now[0]?.of ?? '-'} ${now.length}`);
        busy(now.length > 1_000 ? 62 : 0);
        return now;
      }),
    );
  const first = step('first', null);
  const second = step('second', first);
  return { work, last: step('last', second) };
}

describe('a long list that is worked out ahead', () => {
  it('is told once, when all of it is ready, and each part is worked out once in a moment of its own', async () => {
    const fills = list('ahead-1');
    const { work, last } = page((get) => get(fills.one).data?.value ?? []);
    const told: number[] = [];
    hears(last, (now) => told.push(now.length));
    work.length = 0;
    await fills.says(rows('ann', 2_000));
    const [made, heard]: [number[], number[]] = [[], []];
    for (let moment = 0; moment < 6 && told.length === 0; moment += 1) {
      made.push(work.length);
      heard.push(told.length);
      await soon();
    }
    // nothing in the moment the answer came, then one part in each, and the telling after the last
    expect(made).toEqual([0, 1, 2, 3]);
    expect(heard).toEqual([0, 0, 0, 0]);
    expect(told).toEqual([2_000]);
    expect(work).toEqual(['first ann 2000', 'second ann 2000', 'last ann 2000']);
    await quiet();
    expect(told).toEqual([2_000]);
  });

  it('gives whoever asks in between the figures of now, and never tells the older ones after the newer', async () => {
    const fills = list('ahead-2');
    const { last } = page((get) => get(fills.one).data?.value ?? []);
    const told: number[] = [];
    hears(last, (now) => told.push(now.length));
    await fills.says(rows('ann', 2_000));
    // one part is made by now, and a new trade comes
    await soon();
    await fills.says(rows('ann', 2_001));
    expect(last.read()).toHaveLength(2_001);
    await quiet();
    expect(last.read()).toHaveLength(2_001);
    expect(told.at(-1)).toBe(2_001);
    expect([...told].sort((a, b) => a - b)).toEqual(told);
  });

  it('holds up neither a stop nor a failure', async () => {
    const [fills, orders] = [list('ahead-3'), list('ahead-orders')];
    const { last } = page((get) => get(fills.one).data?.value ?? []);
    const heard: string[] = [];
    hears(last, (now) => heard.push(`fills ${now.length}`));
    hears(fills.one, (now) => now.failure && heard.push('failed'));
    hears(orders.one, () => heard.push(`orders ${of(orders.one).length}`));
    await orders.says(rows('stop', 1));
    await quiet();
    heard.length = 0;
    // a second stop is told in the moment it is known, while the trades wait for their turn
    await fills.says(rows('ann', 2_000));
    await orders.says(rows('stop', 2));
    for (let k = 0; k < 20; k += 1) await Promise.resolve();
    expect(heard).toEqual(['orders 2']);
    await quiet();
    expect(heard).toContain('fills 2000');
    heard.length = 0;
    await fills.says(rows('ann', 2_005));
    await fills.says(null);
    await soon();
    // the last good answer stands, and that the newest read failed is known at once
    expect(heard).toContain('failed');
    expect(fills.one.read()).toMatchObject({ failure: { ok: false } });
    await quiet();
    expect(last.read()).toHaveLength(2_005);
  });

  it('shows nobody the list of whoever stood here before', async () => {
    signIn('11111111-1111-4111-8111-111111111111');
    const lists = perKey((user) => list(`ahead-of-${user}`));
    const { work, last } = page((get) => {
      const user = get(userId);
      return user === null ? [] : (get(lists(user).one).data?.value ?? []);
    });
    const [ann, ben] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222'];
    const told: (string | undefined)[] = [];
    hears(last, (now) => told.push(`${userId.read()?.[0]} sees ${now[0]?.of ?? 'nothing'}`));
    await lists(ann).says(rows('1', 2_000));
    await soon();
    signIn(ben);
    expect(last.read()).toEqual([]);
    work.length = 0;
    await quiet();
    expect(work.filter((one) => one.includes(' 1 '))).toEqual([]);
    await lists(ben).says(rows('2', 3_000));
    await quiet();
    expect(told.filter((one) => one === '2 sees 1' || one === '1 sees 2')).toEqual([]);
    expect(told.at(-1)).toBe('2 sees 2');
  });

  it('leaves nothing standing for whoever signs out', async () => {
    const ann = '11111111-1111-4111-8111-111111111111';
    signIn(ann);
    const fills = list('ahead-signs-out');
    const { work, last } = page((get) => (get(userId) === ann ? (get(fills.one).data?.value ?? []) : []));
    const told: string[] = [];
    hears(last, (now) => told.push(`${userId.read() === null ? 'nobody' : 'ann'} sees ${now.length}`));
    await fills.says(rows('ann', 2_000));
    await soon();
    expect(work.at(-1)).toBe('first ann 2000');
    void signOut();
    expect(userId.read()).toBeNull();
    expect(last.read()).toEqual([]);
    work.length = 0;
    await quiet();
    expect(work.filter((one) => one.includes('ann'))).toEqual([]);
    expect(told.filter((one) => one.startsWith('nobody') && one !== 'nobody sees 0')).toEqual([]);
    expect(last.read()).toEqual([]);
  });

  it('stops working once nobody watches', async () => {
    const fills = list('ahead-5');
    const { work, last } = page((get) => get(fills.one).data?.value ?? []);
    hears(last, () => undefined);
    await fills.says(rows('ann', 2_000));
    await soon();
    const done = work.length;
    offs.pop()!();
    await quiet();
    expect(work.length).toBeLessThanOrEqual(done);
  });
});
