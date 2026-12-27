import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { add, ZERO } from '@intafaced/ledger-client/money';
import type { UserVenueFill, UserVenueFundingPayment, VenueLegOutcome, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { newAccount } from './account.js';
import { AccountChange } from './change.js';
import { KeptLists } from './kept-lists.js';
import { a, BTC, f, fillsOf, key, market, money, openOf, order, person, positionOf, send, signed, world } from './practice.testkit.js';
import { PracticeStore } from './store.js';

const ann = person('perf-ann');
const ben = person('perf-ben');

const taken = (outcome: VenueSubmitOutcome): boolean => outcome.definite && outcome.accepted;
const refusal = (outcome: VenueSubmitOutcome) => (outcome.definite && !outcome.accepted ? outcome.refusal.code : null);
const legs = (outcome: VenueSubmitOutcome): readonly VenueLegOutcome[] =>
  outcome.definite && outcome.accepted ? (outcome.legs ?? []) : [];
const codeOf = async (work: Promise<unknown>): Promise<unknown> =>
  work.then(
    () => 'taken',
    (e: { refusal?: { code: string } }) => e.refusal?.code ?? e,
  );

describe('practice store async backup, batched points, and conservation invariants', () => {
  // Catches: an order still shown as open after cancellation, a changed older page or history from another account.
  it('shows the latest committed status for the same order id and agrees with the reopened file', async () => {
    const w = world();
    try {
      w.live('BTC', { bid: '100000', ask: '100010' });
      const resting = order('buy', { amount: '0.02', price: '98000' });
      expect(taken(await send(w, ann, resting))).toBe(true);
      const list = async () => (await w.venue.orderHistory(ann.account)).value;
      const before = await list();
      expect(before.map((r) => r.order.status)).toEqual(['open']);
      expect(taken(await send(w, ben, market('buy', { amount: '0.01', price: '101000' })))).toBe(true);
      const other = (await w.venue.orderHistory(ben.account)).value;
      expect(taken(await send(w, ann, market('buy', { amount: '0.03', price: '101000' })))).toBe(true);
      const both = await list();
      expect(both.map((r) => r.order.status)).toEqual(['filled', 'open']);
      expect(taken(await send(w, ann, { kind: 'cancel_order', symbol: BTC, clientOrderKey: resting.clientOrderKey }))).toBe(true);
      const after = await list();
      expect(after.map((r) => r.order.status)).toEqual(['filled', 'canceled']);
      expect(after[1]?.order.venueClientOrderId).toBe(before[0]?.order.venueClientOrderId);
      expect(after[0]).toEqual(both[0]);
      expect(both[1]?.order.status).toBe('open');
      expect(before[0]?.order.status).toBe('open');
      w.restart();
      expect(await list()).toEqual(after);
      expect((await w.venue.orderHistory(ben.account)).value).toEqual(other);
    } finally {
      w.close();
    }
  });

  // Catches: a backup that fails under EXCLUSIVE locking mode, loses data, or leaves a half-written .next file on error.
  it('copies a live EXCLUSIVE-locked database asynchronously into a standalone readable store and cleans up .next on failure', async () => {
    const w = world();
    w.live('BTC', { bid: '100000', ask: '100010' });
    expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000' })))).toBe(true);
    expect(taken(await send(w, ann, order('buy', { amount: '0.02', price: '98000' })))).toBe(true);
    expect(taken(await send(w, ann, market('buy', { amount: '0.01', price: '101000', symbol: 'BTC-USDC' })))).toBe(true);

    // Live store stays open with PRAGMA locking_mode = EXCLUSIVE while backup runs.
    const backupPath = await w.copy();
    expect(existsSync(backupPath)).toBe(true);
    expect(existsSync(`${backupPath}.next`)).toBe(false);

    const restored = new PracticeStore(backupPath);
    try {
      const accounts = restored.load();
      expect(accounts).toHaveLength(1);
      const [loaded] = accounts;
      expect(loaded!.owner).toBe(ann.wallet.address.toLowerCase());
      expect(f(loaded!.booked)).toBe(await money(w, ann));
      expect(loaded!.positions.get(BTC)?.size).toBe(a('0.05'));
      expect(loaded!.orders.size).toBe(1);
      expect(loaded!.coins.get('BTC')).toBeGreaterThan(ZERO);
      expect(restored.fills(loaded!.no, 0)).toHaveLength(2);
    } finally {
      restored.close();
    }

    // Cleanup of .next when renameSync fails (target is an existing directory so backup writes .next, then rename throws).
    const dir = mkdtempSync(join(tmpdir(), 'practice-bak-fail-'));
    try {
      const targetDir = join(dir, 'occupied');
      mkdirSync(targetDir);
      const store = new PracticeStore(join(dir, 'live.sqlite'));
      try {
        store.open(ann.wallet.address.toLowerCase(), new Date(w.now));
        await expect(store.copyTo(targetDir)).rejects.toThrow();
        expect(existsSync(`${targetDir}.next`)).toBe(false);
        await expect(store.copyTo(join(dir, 'missing-parent', 'out.sqlite'))).rejects.toThrow();
        expect(existsSync(join(dir, 'missing-parent', 'out.sqlite.next'))).toBe(false);
      } finally {
        store.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
      w.close();
    }
  });

  // Catches: non-atomic batched tick point writes leaving partial points on error, or 5-minute tick skipping open accounts.
  it('writes batched points in one atomic transaction and records all open accounts on five-minute tick', async () => {
    const store = new PracticeStore(':memory:');
    try {
      store.points([
        { no: 1, at: 1_000, value: a('10000'), pnl: a('0') },
        { no: 2, at: 1_000, value: a('25000'), pnl: a('500') },
        { no: 1, at: 301_000, value: a('10100'), pnl: a('100') },
      ]);
      expect(store.line(1, 0, 100).map((p) => [p.at.getTime(), f(p.value), f(p.pnl)])).toEqual([
        [1_000, '10000', '0'],
        [301_000, '10100', '100'],
      ]);
      expect(store.line(2, 0, 100).map((p) => [p.at.getTime(), f(p.value), f(p.pnl)])).toEqual([[1_000, '25000', '500']]);

      // Second row violates STRICT INTEGER column: whole batch must roll back so first row is not committed.
      expect(() =>
        store.points([
          { no: 3, at: 2_000, value: a('999'), pnl: a('0') },
          { no: 1.5, at: 2_000, value: a('1'), pnl: a('0') },
        ]),
      ).toThrow();
      expect(store.line(3, 0, 100)).toEqual([]);
    } finally {
      store.close();
    }

    const w = world();
    try {
      w.live('BTC', { bid: '100000', ask: '100010' });
      expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000' })))).toBe(true);
      expect(taken(await send(w, ben, market('sell', { amount: '0.05', price: '99000' })))).toBe(true);
      w.now += 300_000;
      w.live('BTC', { bid: '100500', ask: '100510' });
      w.venue.tick();
      const [annHist, benHist] = await Promise.all([
        w.venue.accountHistory(ann.account, 'day'),
        w.venue.accountHistory(ben.account, 'day'),
      ]);
      const annPoints = annHist.value.accountValue.known ? annHist.value.accountValue.value : [];
      const benPoints = benHist.value.accountValue.known ? benHist.value.accountValue.value : [];
      expect(annPoints.some((p) => p.at.getTime() === w.now)).toBe(true);
      expect(benPoints.some((p) => p.at.getTime() === w.now)).toBe(true);
    } finally {
      w.close();
    }
  });

  // Catches: the venue silent for seconds at the full hour, because each account waited for the disk by itself (beta, 26 Dec 2026, 09:00).
  it('writes the funding of a full hour for many accounts at once, and pays each what it paid alone', async () => {
    const people = ['one', 'two', 'three', 'four'].map((word) => person(`full-hour-${word}`));
    const hour = '2026-12-22T11:00:00Z';
    const paidBy = async (all: typeof people) => {
      const w = world();
      const commits = vi.spyOn(DatabaseSync.prototype, 'exec');
      const written = () => commits.mock.calls.filter(([sql]) => sql === 'COMMIT').length;
      try {
        w.live('BTC', { bid: '100000', ask: '100010' });
        for (const who of all)
          expect(taken(await send(w, who, market('buy', { amount: `0.0${people.indexOf(who) + 1}`, price: '101000' })))).toBe(true);
        w.now = Date.parse('2026-12-22T11:00:05Z');
        w.live('BTC', { bid: '100000', ask: '100010' });
        commits.mockClear();
        w.venue.tick();
        const counting = written();
        w.rates.push({ timeMs: Date.parse(hour), rate: '0.0001', premium: null });
        // The tick asked before there was a rate. What it asked has to be over first.
        await w.venue.settleFunding();
        commits.mockClear();
        await w.venue.settleFunding();
        await w.venue.settleFunding();
        const paying = written();
        w.restart();
        const paid = [];
        for (const who of all)
          paid.push((await w.venue.fundingPayments(who.account, new Date(0))).value.map((p) => [p.periodAt.toISOString(), f(p.amount)]));
        return { counting, paying, paid };
      } finally {
        commits.mockRestore();
        w.close();
      }
    };
    const together = await paidBy(people);
    expect(together.paid.map((p) => p.length)).toEqual([1, 1, 1, 1]);
    // Whatever else a tick writes (the points of five minutes) is the same for one account and for four.
    const alone = [];
    for (const who of people) alone.push(await paidBy([who]));
    expect(together.paid).toEqual(alone.map(({ paid }) => paid[0]));
    expect(alone.map(({ counting }) => counting)).toEqual(people.map(() => together.counting));
    expect(together.paying).toBeLessThanOrEqual(1);
  });

  // Catches: one account that can't be written keeping everybody else's hour from being counted, or losing its own.
  it('lets an account that is refused at the full hour hold only itself back, and pays it later, once', async () => {
    const w = world();
    const commitAll = PracticeStore.prototype.commitAll;
    let refused: string | null = ben.wallet.address.toLowerCase();
    const refusing = vi.spyOn(PracticeStore.prototype, 'commitAll').mockImplementation(function (this: PracticeStore, changes) {
      if (changes.some((c) => c.state.owner === refused && c.at.getTime() >= Date.parse('2026-12-22T11:00:00Z')))
        throw new Error('TEST the disk said no');
      return commitAll.call(this, changes);
    });
    const paid = async (who: typeof ann) => (await w.venue.fundingPayments(who.account, new Date(0))).value.map((p) => f(p.amount));
    try {
      w.live('BTC', { bid: '100000', ask: '100010' });
      expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000' })))).toBe(true);
      expect(taken(await send(w, ben, market('sell', { amount: '0.05', price: '99000' })))).toBe(true);
      w.now = Date.parse('2026-12-22T11:00:05Z');
      w.live('BTC', { bid: '100000', ask: '100010' });
      w.rates.push({ timeMs: Date.parse('2026-12-22T11:00:00Z'), rate: '0.0001', premium: null });
      w.venue.tick();
      await w.venue.settleFunding();
      await w.venue.settleFunding();
      expect(await paid(ann)).toEqual(['-0.5']);
      expect(await paid(ben)).toEqual([]);
      expect(w.warnings.join()).toContain('TEST the disk said no');

      refused = null;
      w.now += 60_000;
      w.live('BTC', { bid: '100000', ask: '100010' });
      w.opens.push({ openMs: Date.parse('2026-12-22T11:00:00Z'), open: '100000', high: '1', low: '1', close: '1', volume: '1' });
      w.venue.tick();
      await w.venue.settleFunding();
      await w.venue.settleFunding();
      expect(await paid(ben)).toEqual(['0.5']);
      expect(await paid(ann)).toEqual(['-0.5']);
    } finally {
      refusing.mockRestore();
      w.close();
    }
  });

  // Catches: cached conservation snapshots or sequence counters letting a tampered money or coin delta slip through, or corrupting cache on rollback.
  it('enforces exact money and coin conservation on every commit and recovers cleanly after a rejected commit', () => {
    const store = new PracticeStore(':memory:');
    try {
      const now = new Date('2026-12-22T10:10:00Z');
      const opened = store.open(ann.wallet.address.toLowerCase(), now);

      const grant = new AccountChange(opened, now);
      grant.book('start', 'start:practice', a('1000'));
      grant.state.cash = add(grant.state.cash, a('1000'));
      grant.state.granted = a('1000');
      store.commit(grant.written(null));

      // Tampered money delta: entry says -10, state.booked & state.cash still 1000.
      const badMoney = new AccountChange(grant.state, now);
      badMoney.entries.push({ kind: 'fill', ref: 'tamper:money', amount: a('-10') });
      expect(() => store.commit(badMoney.written(null))).toThrow(/does not add up/);

      // Tampered cash vs booked mismatch: booked updated to 990, cash left at 1000.
      const badCash = new AccountChange(grant.state, now);
      badCash.book('fill', 'tamper:cash', a('-10'));
      expect(() => store.commit(badCash.written(null))).toThrow(/does not add up/);

      // Tampered coin delta: coin entry without matching state.coins update.
      const badCoinEntry = new AccountChange(grant.state, now);
      badCoinEntry.coinEntries.push({ coin: 'BTC', ref: 'tamper:coin-entry', amount: a('1') });
      expect(() => store.commit(badCoinEntry.written(null))).toThrow(/does not add up/);

      // Tampered coin balance: state.coins mutated with no coin entry.
      const badCoinState = new AccountChange(grant.state, now);
      badCoinState.state.coins.set('BTC', a('1'));
      expect(() => store.commit(badCoinState.written(null))).toThrow(/does not add up/);

      // Valid commit after multiple rolled-back commits still succeeds and reloads with full DB conservation intact.
      const valid = new AccountChange(grant.state, new Date(now.getTime() + 1_000));
      valid.put('coin', 'coin:valid:1', a('-100'));
      valid.hold('BTC', 'coin:valid:1', a('0.001'));
      store.commit(valid.written(null));

      const reloaded = store.load();
      expect(reloaded).toHaveLength(1);
      expect(f(reloaded[0]!.booked)).toBe('900');
      expect(f(reloaded[0]!.cash)).toBe('900');
      expect(f(reloaded[0]!.coins.get('BTC')!)).toBe('0.001');
    } finally {
      store.close();
    }
  });
});

describe('single-hash signature verification and rollback safety', () => {
  // Catches: forged, bit-flipped, malformed, or tampered signatures passing after single-hash ecrecover optimization.
  it('rejects forged, bit-flipped, malformed, and payload-tampered signatures identically', async () => {
    const w = world();
    try {
      w.live('BTC', { bid: '100000', ask: '100010' });
      const { prepared, signature } = await signed(w, ann, market('buy', { amount: '0.05', price: '101000' }));

      // Wrong signer signing the exact typedData.
      const forged = await ben.wallet.signTypedData(prepared.typedData as Parameters<typeof ben.wallet.signTypedData>[0]);
      expect(await codeOf(w.venue.submit(prepared, { digest: prepared.digest, signature: forged, signedBy: ann.wallet.address }))).toBe(
        'signature_mismatch',
      );

      // Bit-flipped valid signature (independent ecrecover must derive a different signer and reject).
      const flippedTail = signature.signature.endsWith('0') ? '1' : '0';
      const bitFlipped = `${signature.signature.slice(0, -1)}${flippedTail}`;
      expect(await codeOf(w.venue.submit(prepared, { ...signature, signature: bitFlipped }))).toBe('signature_mismatch');

      // Malformed / non-hex signature.
      expect(await codeOf(w.venue.submit(prepared, { ...signature, signature: 'not-a-hex-sig' }))).toBe('signature_mismatch');
      expect(await codeOf(w.venue.submit(prepared, { ...signature, signature: '0x1234' }))).toBe('signature_mismatch');

      // Mutated intent payload with original signature.
      const mutated = { ...prepared, intent: market('buy', { amount: '0.06', price: '101000' }) };
      expect(await codeOf(w.venue.submit(mutated, signature))).toBe('signature_mismatch');

      // Original untouched signature still succeeds cleanly.
      expect(taken(await w.venue.submit(prepared, signature))).toBe(true);
      expect(f((await positionOf(w, ann))!.size)).toBe('0.05');
    } finally {
      w.close();
    }
  });

  // Catches: mutated orders, positions, balances, or self-trade cancels leaking after a refused single order, failed replace_order, or partially-failing place_orders.
  it('rolls back all state cleanly on refused single order, failed replace_order, and partially-failing place_orders', async () => {
    const w = world();
    try {
      w.live('BTC', { bid: '100000', ask: '100010' });

      // Seed position, resting sell (which a big buy would cancel via self-trade prevention if not rolled back), and coin balance.
      expect(taken(await send(w, ann, market('buy', { amount: '0.05', price: '101000' })))).toBe(true);
      const restingSell = order('sell', { amount: '0.02', price: '100500' });
      expect(taken(await send(w, ann, restingSell))).toBe(true);
      expect(taken(await send(w, ann, market('buy', { amount: '0.01', price: '101000', symbol: 'BTC-USDC' })))).toBe(true);

      const snapshot = async () => ({
        money: await money(w, ann),
        balances: (await w.venue.balances(ann.account)).value,
        position: await positionOf(w, ann),
        open: await openOf(w, ann),
        fills: await fillsOf(w, ann),
      });
      const beforeRefusal = await snapshot();

      // Single place_order that triggers self-trade cancel + full fill mutations before failing free-margin check.
      expect(refusal(await send(w, ann, market('buy', { amount: '3', price: '101000' })))).toBe('insufficient_balance');
      expect(await snapshot()).toEqual(beforeRefusal);

      // Failed replace_order must roll back the cancel of the resting order too.
      const existingCloid = beforeRefusal.open[0]!.venueClientOrderId!;
      expect(
        refusal(
          await send(w, ann, {
            kind: 'replace_order',
            symbol: BTC,
            venueClientOrderId: existingCloid,
            order: order('buy', { amount: '3', price: '99000' }),
          }),
        ),
      ).toBe('insufficient_balance');
      expect(await snapshot()).toEqual(beforeRefusal);

      // Partially-failing place_orders: leg 1 succeeds, leg 2 mutates & fails balance, leg 3 succeeds.
      const leg1 = order('buy', { amount: '0.02', price: '98000', clientOrderKey: key('batch-ok-1') });
      const leg2 = market('buy', { amount: '3', price: '101000', clientOrderKey: key('batch-fail-2') });
      const leg3 = order('buy', { amount: '0.03', price: '97000', clientOrderKey: key('batch-ok-3') });
      const batch = await send(w, ann, { kind: 'place_orders', actionKey: key('batch'), orders: [leg1, leg2, leg3] });
      expect(taken(batch)).toBe(true);
      expect(legs(batch).map((l) => (l.accepted ? 'accepted' : l.refusal.code))).toEqual(['accepted', 'insufficient_balance', 'accepted']);

      // Resting sell + leg1 + leg3 are open; ZERO extra fills or position size leaked from failed leg 2.
      expect((await openOf(w, ann)).map((o) => [o.side, f(o.price), f(o.amount)])).toEqual([
        ['sell', '100500', '0.02'],
        ['buy', '98000', '0.02'],
        ['buy', '97000', '0.03'],
      ]);
      expect(await fillsOf(w, ann)).toEqual(beforeRefusal.fills);
      expect(await positionOf(w, ann)).toEqual(beforeRefusal.position);

      // Cross an hour boundary so countFunding mutates tx.state.owed before a refused order; refusal must roll back the order while preserving funding owed.
      w.now = Date.parse('2026-12-22T11:00:05Z');
      w.live('BTC', { bid: '100000', ask: '100010' });
      expect(refusal(await send(w, ann, market('buy', { amount: '3', price: '101000' })))).toBe('insufficient_balance');
      expect(await fillsOf(w, ann)).toEqual(beforeRefusal.fills);
      w.rates.push({ timeMs: Date.parse('2026-12-22T11:00:00Z'), rate: '0.0001', premium: null });
      await w.venue.settleFunding();
      expect((await w.venue.fundingPayments(ann.account, new Date(0))).value).toHaveLength(1);

      // Restart verifies persisted DB passes full conservation check after all rollbacks.
      w.restart();
      w.live('BTC', { bid: '100000', ask: '100010' });
      expect(await openOf(w, ann)).toHaveLength(3);
    } finally {
      w.close();
    }
  });
});

describe('incremental KeptLists append on commit', () => {
  const sampleFill = (id: string, atMs: number): UserVenueFill => ({
    fillId: id,
    venueClientOrderId: `cloid:${id}`,
    symbol: BTC,
    side: 'buy',
    price: a('100000'),
    amount: a('0.01'),
    role: 'taker',
    venueFee: a('0.35'),
    builderFee: ZERO,
    feeAsset: 'USDC',
    realisedPnl: null,
    filledAt: new Date(atMs),
    positionBefore: ZERO,
  });

  const sampleFunding = (symbol: string, atMs: number): UserVenueFundingPayment => ({
    paymentId: `funding:${symbol}:${atMs}`,
    symbol,
    side: 'long',
    size: a('0.05'),
    markPrice: a('100000'),
    rate: a('0.0001'),
    amount: a('-0.5'),
    asset: 'USDC',
    periodAt: new Date(atMs),
  });

  // Catches: KeptLists.append allocating for uncached accounts, keeping stale slices, mutating frozen references, or letting out-of-order rows corrupt binary search.
  it('appends in-order items cleanly in KeptLists and drops cache on out-of-order or invalid rows', () => {
    interface Row {
      readonly id: string;
      readonly at: Date;
    }
    const lists = new KeptLists<Row>();
    const at = (r: Row) => r.at;
    const ordered = (prev: Row, next: Row) =>
      prev.at.getTime() < next.at.getTime() || (prev.at.getTime() === next.at.getTime() && prev.id < next.id);

    // Uncached account: append is a strict no-op and must not allocate a cache entry.
    lists.append(99, [{ id: 'a', at: new Date(1_000) }], ordered);
    expect(lists.has(99)).toBe(false);

    // Empty cached list -> append -> brand-new frozen reference without re-invoking loader.
    const backing: Row[] = [];
    const loader = vi.fn(() => [...backing]);
    const empty = lists.since(1, 0, { at, all: loader });
    expect(empty).toEqual([]);
    expect(Object.isFrozen(empty)).toBe(true);
    expect(loader).toHaveBeenCalledTimes(1);

    const r1: Row = { id: 'a', at: new Date(1_000) };
    backing.push(r1);
    lists.append(1, [r1], ordered);
    const after1 = lists.since(1, 0, { at, all: loader });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(after1)).toBe(true);
    expect(after1).not.toBe(empty);
    expect(after1).toEqual([r1]);

    // Prime derived slice (both hit and EMPTY past tail), then append more in-order rows.
    const emptyPastTail = lists.since(1, 2_000, { at, all: loader });
    expect(emptyPastTail).toEqual([]);
    const r2: Row = { id: 'b', at: new Date(2_000) };
    const r3: Row = { id: 'c', at: new Date(2_000) };
    backing.push(r2, r3);
    lists.append(1, [r2, r3], ordered);
    const after3 = lists.since(1, 0, { at, all: loader });
    const sliceFrom2000 = lists.since(1, 2_000, { at, all: loader });
    expect(loader).toHaveBeenCalledTimes(1);
    expect(Object.isFrozen(after3)).toBe(true);
    expect(after3).not.toBe(after1);
    expect(after3).toEqual([r1, r2, r3]);
    expect(Object.isFrozen(sliceFrom2000)).toBe(true);
    expect(sliceFrom2000).toEqual([r2, r3]);

    // Empty append leaves frozen reference intact.
    lists.append(1, [], ordered);
    expect(lists.since(1, 0, { at, all: loader })).toBe(after3);

    // Custom ordered predicate failure (same timestamp, id 'b' < 'c' violated) drops cache cleanly.
    const r4: Row = { id: 'a', at: new Date(2_000) };
    backing.push(r4);
    lists.append(1, [r4], ordered);
    expect(lists.has(1)).toBe(false);
    expect(lists.since(1, 0, { at, all: loader })).toEqual([r1, r2, r3, r4]);
    expect(loader).toHaveBeenCalledTimes(2);

    // Invalid Date on empty list also drops cache instead of marking sorted: true.
    const emptyLoader = vi.fn(() => [] as Row[]);
    lists.since(2, 0, { at, all: emptyLoader });
    lists.append(2, [{ id: 'bad', at: new Date(Number.NaN) }]);
    expect(lists.has(2)).toBe(false);

    // Already-unsorted list drops cache on append instead of falsely marking sorted: true.
    const unsortedLoader = vi.fn((): Row[] => [
      { id: 'late', at: new Date(2_000) },
      { id: 'early', at: new Date(1_000) },
    ]);
    lists.since(3, 0, { at, all: unsortedLoader });
    lists.append(3, [{ id: 'next', at: new Date(3_000) }]);
    expect(lists.has(3)).toBe(false);

    // Account with only a named list (no `all`) drops cache on append so stale named entries are cleared.
    lists.list(4, 'only-named', () => [r1]);
    expect(lists.has(4)).toBe(true);
    lists.append(4, [r2]);
    expect(lists.has(4)).toBe(false);
  });

  // Catches: PracticeStore re-querying SQLite fills/fundings on post-trade reads, serving stale slices/ETags, leaking rolled-back fills into cache, violating binary search on out-of-order fills, or skipping cache clears on replace/bringBack.
  it('incrementally appends committed fills and fundings without re-reading SQLite, handles rollback, out-of-order fallback, and replace/bringBack', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'practice-kept-fills-'));
    const dbPath = join(dir, 'practice.sqlite');
    const fillsSql = 'SELECT body FROM fills WHERE account = ? ORDER BY seq';
    const fundingsSql = 'SELECT body FROM fundings WHERE account = ? ORDER BY at, ref';
    let fillsAllSpy: ReturnType<typeof vi.spyOn> | null = null;
    let fundingsAllSpy: ReturnType<typeof vi.spyOn> | null = null;
    const trackedDbs = new Set<DatabaseSync>();
    const origPrepare = DatabaseSync.prototype.prepare;
    const prepareSpy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
      const stmt = origPrepare.call(this, sql);
      if (trackedDbs.size === 0) trackedDbs.add(this);
      if (trackedDbs.has(this) && sql === fillsSql) fillsAllSpy = vi.spyOn(stmt, 'all');
      if (trackedDbs.has(this) && sql === fundingsSql) fundingsAllSpy = vi.spyOn(stmt, 'all');
      return stmt;
    });
    const store = new PracticeStore(dbPath);
    try {
      const countReads = (table: 'fills' | 'fundings') => (table === 'fills' ? fillsAllSpy : fundingsAllSpy)?.mock.calls.length ?? 0;

      const t0 = Date.parse('2026-12-22T10:00:00Z');
      let state = store.open(ann.wallet.address.toLowerCase(), new Date(t0));
      const no = state.no;

      // Seed fill 1 before priming cache (uncached commit must not query fills or allocate cache).
      const c1 = new AccountChange(state, new Date(t0 + 1_000));
      c1.fills.push(sampleFill('fill:1', t0 + 1_000));
      store.commit(c1.written(null));
      state = c1.state;
      expect(countReads('fills')).toBe(0);

      // Prime full fills cache and a derived slice past fill 1.
      const primed = store.fills(no, 0);
      const primedSlice = store.fills(no, t0 + 1_500);
      expect(countReads('fills')).toBe(1);
      expect(Object.isFrozen(primed)).toBe(true);
      expect(primed.map((x) => x.fillId)).toEqual(['fill:1']);
      expect(primedSlice).toEqual([]);

      // Commit two more in-order fills (including equal timestamps, like a multi-level book fill).
      const c2 = new AccountChange(state, new Date(t0 + 2_000));
      c2.fills.push(sampleFill('fill:2', t0 + 2_000), sampleFill('fill:3', t0 + 2_000));
      store.commit(c2.written(null));
      state = c2.state;

      const afterAppend = store.fills(no, 0);
      const sliceAfterAppend = store.fills(no, t0 + 1_500);
      const exactBoundarySlice = store.fills(no, t0 + 2_000);
      expect(countReads('fills')).toBe(1);
      expect(Object.isFrozen(afterAppend)).toBe(true);
      expect(afterAppend.every(Object.isFrozen)).toBe(true);
      expect(afterAppend[0]).toBe(primed[0]);
      expect(afterAppend).not.toBe(primed);
      expect(afterAppend.map((x) => x.fillId)).toEqual(['fill:1', 'fill:2', 'fill:3']);
      expect(Object.isFrozen(sliceAfterAppend)).toBe(true);
      expect(sliceAfterAppend).not.toBe(primedSlice);
      expect(sliceAfterAppend.map((x) => x.fillId)).toEqual(['fill:2', 'fill:3']);
      expect(exactBoundarySlice).toBe(sliceAfterAppend);

      // Incrementally appended fills must match a cold SQLite read byte-for-byte.
      const fillSnapPath = join(dir, 'fills-snap.sqlite');
      await store.copyTo(fillSnapPath);
      const fillSnap = new PracticeStore(fillSnapPath);
      try {
        expect(afterAppend).toStrictEqual(fillSnap.fills(no, 0));
      } finally {
        fillSnap.close();
      }

      // Failed/rolled-back commit AFTER INSERT INTO fills ran (duplicate action nonce fails later in the same SQLite transaction).
      const seedAction = new AccountChange(state, new Date(t0 + 2_500));
      seedAction.action = {
        nonce: 'dup-nonce',
        digest: '0x01',
        outcome: {
          definite: true,
          accepted: false,
          refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'seed' },
          asOf: new Date(t0 + 2_500),
        },
      };
      store.commit(seedAction.written(null));
      state = seedAction.state;

      const rolledBack = new AccountChange(state, new Date(t0 + 3_000));
      rolledBack.fills.push(sampleFill('fill:rolled-back', t0 + 3_000));
      rolledBack.action = {
        nonce: 'dup-nonce',
        digest: '0x02',
        outcome: {
          definite: true,
          accepted: false,
          refusal: { venueId: 'practice', code: 'venue_rejected', detail: 'dup' },
          asOf: new Date(t0 + 3_000),
        },
      };
      expect(() => store.commit(rolledBack.written(null))).toThrow();
      const afterRollback = store.fills(no, 0);
      expect(afterRollback.map((x) => x.fillId)).toEqual(['fill:1', 'fill:2', 'fill:3']);
      expect(Object.isFrozen(afterRollback)).toBe(true);

      // Out-of-order fill (earlier filledAt than prior fill) must clear cache and re-read from SQLite without breaking since().
      const readsBeforeOutOfOrder = countReads('fills');
      const outOfOrder = new AccountChange(state, new Date(t0 + 1_500));
      outOfOrder.fills.push(sampleFill('fill:4-early', t0 + 1_500));
      store.commit(outOfOrder.written(null));
      state = outOfOrder.state;

      const reloadedFills = store.fills(no, 0);
      expect(countReads('fills')).toBe(readsBeforeOutOfOrder + 1);
      expect(Object.isFrozen(reloadedFills)).toBe(true);
      expect(reloadedFills.map((x) => x.fillId)).toEqual(['fill:1', 'fill:2', 'fill:3', 'fill:4-early']);
      expect(store.fills(no, t0 + 1_500).map((x) => x.fillId)).toEqual(['fill:2', 'fill:3', 'fill:4-early']);

      // Funding incremental append (strict (periodAt, paymentId) order) and out-of-order tie-breaker fallback.
      const f1Change = new AccountChange(state, new Date(t0 + 3_600_000));
      f1Change.fundings.push(sampleFunding('ETH-USD', t0 + 3_600_000));
      store.commit(f1Change.written(null));
      state = f1Change.state;

      const fundings1 = store.fundings(no, 0);
      expect(countReads('fundings')).toBe(1);
      expect(Object.isFrozen(fundings1)).toBe(true);
      expect(fundings1.map((x) => x.paymentId)).toEqual([`funding:ETH-USD:${t0 + 3_600_000}`]);

      const f2Change = new AccountChange(state, new Date(t0 + 7_200_000));
      f2Change.fundings.push(sampleFunding('ETH-USD', t0 + 7_200_000));
      store.commit(f2Change.written(null));
      state = f2Change.state;

      const fundings2 = store.fundings(no, 0);
      expect(countReads('fundings')).toBe(1);
      expect(Object.isFrozen(fundings2)).toBe(true);
      expect(fundings2).not.toBe(fundings1);
      expect(fundings2.map((x) => x.paymentId)).toEqual([`funding:ETH-USD:${t0 + 3_600_000}`, `funding:ETH-USD:${t0 + 7_200_000}`]);

      // Incrementally appended fundings must match a cold SQLite read byte-for-byte.
      const fundingSnapPath = join(dir, 'fundings-snap.sqlite');
      await store.copyTo(fundingSnapPath);
      const fundingSnap = new PracticeStore(fundingSnapPath);
      try {
        expect(fundings2).toStrictEqual(fundingSnap.fundings(no, 0));
      } finally {
        fundingSnap.close();
      }

      // Same hour as previous funding, lexicographically earlier ref -> must fall back to SQLite ORDER BY at, ref.
      const f3Change = new AccountChange(state, new Date(t0 + 7_200_500));
      f3Change.fundings.push(sampleFunding('BTC-USD', t0 + 7_200_000));
      store.commit(f3Change.written(null));
      state = f3Change.state;

      const fundings3 = store.fundings(no, 0);
      expect(countReads('fundings')).toBe(2);
      expect(fundings3.map((x) => x.paymentId)).toEqual([
        `funding:ETH-USD:${t0 + 3_600_000}`,
        `funding:BTC-USD:${t0 + 7_200_000}`,
        `funding:ETH-USD:${t0 + 7_200_000}`,
      ]);

      // replace() and bringBack() clear cached lists cleanly for both accounts.
      const copyNo = store.nextNo();
      const copyInit = new AccountChange(newAccount(copyNo, state.owner, new Date(t0 + 8_000_000)), new Date(t0 + 8_000_000));
      copyInit.fills.push(sampleFill('fill:copy:1', t0 + 8_000_000));
      const readsBeforeReplace = countReads('fills');
      store.replace(no, copyInit.written(null), { before: no, body: { address: null } });

      expect(store.fills(copyNo, 0).map((x) => x.fillId)).toEqual(['fill:copy:1']);
      expect(countReads('fills')).toBe(readsBeforeReplace + 1);
      // Original account's cache was also cleared by replace().
      expect(store.fills(no, 0).map((x) => x.fillId)).toEqual(['fill:1', 'fill:2', 'fill:3', 'fill:4-early']);
      expect(countReads('fills')).toBe(readsBeforeReplace + 2);

      const restoredChange = new AccountChange(store.aside(no), new Date(t0 + 9_000_000));
      restoredChange.fills.push(sampleFill('fill:5-restored', t0 + 9_000_000));
      const readsBeforeBringBack = countReads('fills');
      store.bringBack(copyNo, restoredChange.written(null));

      const afterBringBack = store.fills(no, 0);
      expect(countReads('fills')).toBe(readsBeforeBringBack + 1);
      expect(afterBringBack.map((x) => x.fillId)).toEqual(['fill:1', 'fill:2', 'fill:3', 'fill:4-early', 'fill:5-restored']);
      expect(store.fills(copyNo, 0).map((x) => x.fillId)).toEqual(['fill:copy:1']);
      expect(countReads('fills')).toBe(readsBeforeBringBack + 2);

      // Live store's cached lists match a fresh cold SQLite read byte-for-byte.
      const liveFills = store.fills(no, 0);
      const liveFundings = store.fundings(no, 0);
      store.close();

      const fresh = new PracticeStore(dbPath);
      try {
        expect(liveFills).toStrictEqual(fresh.fills(no, 0));
        expect(liveFundings).toStrictEqual(fresh.fundings(no, 0));
      } finally {
        fresh.close();
      }
    } finally {
      prepareSpy.mockRestore();
      try {
        store.close();
      } catch {
        // already closed above
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the list of markets, of which only those that moved are made again', () => {
  // Catches: an old price, a closed home market shown as open, a passed funding hour or an old fee kept in a row that was thought still.
  it('says after every step what an exchange that never made a list before says, and keeps the row of a market that stayed as it was', async () => {
    type World = ReturnType<typeof world>;
    const priced = (w: World, coin: string, over: { mark?: string; funding?: string | null; openInterest?: string | null }) =>
      w.venue.onPrices({
        coin,
        mark: '100000',
        oracle: '100001',
        dayOpen: null,
        funding: '0.0000125',
        openInterest: '10',
        dayBaseVolume: null,
        dayVolume: null,
        ...over,
      });
    const steps: readonly ((w: World) => unknown)[] = [
      (w) => w.live('BTC', { bid: '100000', ask: '100010' }),
      (w) => w.live('HYPE', { bid: '40.1', ask: '40.2' }),
      (w) => w.live('xyz:TSLA', { bid: '250', ask: '251' }),
      (w) => priced(w, 'BTC', {}),
      (w) => priced(w, 'BTC', { funding: '0.00002' }),
      (w) => priced(w, 'BTC', { funding: null, openInterest: '11' }),
      (w) => priced(w, 'BTC', { openInterest: null, mark: '100002' }),
      (w) => w.venue.onAway(['HYPE'], 'the line dropped'),
      (w) => w.live('HYPE', { bid: '40.1', ask: '40.2' }),
      (w) => send(w, ann, market('buy', { amount: '60', price: '101000' })),
      (w) => (w.now = Date.parse('2026-12-22T11:00:00Z')),
      (w) => (w.now = Date.parse('2026-12-24T17:59:58Z')),
      (w) => (w.now = Date.parse('2026-12-24T18:00:00Z')),
      (w) => (w.now = Date.parse('2026-12-25T15:00:00Z')),
      (w) => (w.now = Date.parse('2026-12-28T15:00:00Z')),
      (w) => w.venue.list([{ coin: 'HYPE', dex: null, szDecimals: 1, maxLeverage: 5, onlyIsolated: true, marginTiers: [] }]),
      (w) => w.venue.list([{ coin: 'NEW', dex: null, szDecimals: 0, maxLeverage: 3, onlyIsolated: false, marginTiers: [] }]),
      (w) => (w.now -= 3_600_000),
    ];
    const read = async (w: World) => ({
      all: (await w.venue.markets(null)).value,
      anns: (await w.venue.markets(ann.account)).value,
    });
    const open = () => world({ start: '10000000' });
    const w = open();
    const sessions = new Set<unknown>();
    const fees = new Set<unknown>();
    try {
      for (const [i, step] of steps.entries()) {
        w.now += 2_000;
        await step(w);
        const said = await read(w);
        const fresh = open();
        try {
          for (const again of steps.slice(0, i + 1)) {
            fresh.now += 2_000;
            await again(fresh);
          }
          const expected = await read(fresh);
          expect(said).toStrictEqual(expected);
          expect(said.all.map((m) => Object.keys(m))).toEqual(expected.all.map((m) => Object.keys(m)));
        } finally {
          fresh.close();
        }
        for (const m of said.all) if (m.session.known) sessions.add(m.session.value.state);
        for (const m of said.anns) if (m.symbol === BTC && m.takerFeeBps.known) fees.add(f(m.takerFeeBps.value));
      }
      expect(sessions).toEqual(new Set(['open', 'off_hours']));
      expect(fees).toEqual(new Set(['4.5', '4']));

      const before = (await read(w)).all;
      w.now += 2_000;
      expect((await read(w)).all).toBe(before);
      w.prices('BTC', '100500');
      w.now += 2_000;
      const after = (await read(w)).all;
      const moved = after.filter((m, i) => m !== before[i]).map((m) => m.symbol);
      expect(moved).toEqual([BTC, 'BTC-USDC']);
      expect(after.every((m) => Object.isFrozen(m))).toBe(true);
    } finally {
      w.close();
    }
  });
});
