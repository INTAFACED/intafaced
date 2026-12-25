import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { add, ZERO } from '@intafaced/ledger-client/money';
import type { VenueLegOutcome, VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { AccountChange } from './change.js';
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
