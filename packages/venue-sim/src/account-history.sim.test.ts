import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, sub, ZERO } from '@intafaced/ledger-client/money';
import { type PreparedVenueAction, type UserVenueAccount, type VenueIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator } from './simulator.js';
import { TEST_VENUE_MARKETS } from './http-server.js';
import type { TestVenueTypedData } from './signing.js';

/**
 * Issue #11991 at the TEST venue: the account's value and P&L over a range come from its own fills. The value is what the
 * venue counted just after each fill, ended by the value now; the P&L is the realised result of the range's perp fills
 * less their fees. Every figure is TEST.
 */

const a = parseAmount;
const XCRS = TEST_VENUE_MARKETS.find((m) => m.symbol === 'XCRS-PERP')!;
const DAY = 24 * 3_600_000;

function testWallet(name: string) {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role: 'owner', address } as const,
    async sign(prepared: PreparedVenueAction) {
      const t = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({ domain: t.domain, types: t.types, primaryType: t.primaryType, message: t.message });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

describe('accountHistory (#11991): the TEST venue reads the account value and P&L from its own fills', () => {
  it('value after each fill and now; P&L the realised result less fees; a range leaves out older fills', async () => {
    let now = Date.UTC(2026, 11, 1, 6, 0, 0);
    const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [XCRS] });
    const maker = testWallet('history-maker');
    const trader = testWallet('history-trader');
    const makerAccount: UserVenueAccount = { venueId: sim.venue.id, owner: maker.address, subAccount: null };
    const account: UserVenueAccount = { venueId: sim.venue.id, owner: trader.address, subAccount: null };
    sim.deposit(makerAccount, 'USDC', a('100000'), 'chain:history:maker');
    sim.deposit(account, 'USDC', a('1000'), 'chain:history:trader');
    const run = async (who: ReturnType<typeof testWallet>, acc: UserVenueAccount, intent: VenueIntent) => {
      const prepared = await sim.prepare(acc, who.signer, intent);
      return sim.submit(prepared, await who.sign(prepared));
    };
    const order = (side: 'buy' | 'sell', price: string, key: string, reduceOnly = false): VenueIntent => ({
      kind: 'place_order',
      symbol: 'XCRS-PERP',
      side,
      type: 'limit',
      amount: a('2'),
      price: a(price),
      timeInForce: key.startsWith('maker') ? 'GTC' : 'IOC',
      reduceOnly,
      clientOrderKey: key,
      builderFee: null,
    });
    const leverage: VenueIntent = { kind: 'update_leverage', symbol: 'XCRS-PERP', leverageBps: 50_000, marginMode: 'cross' };
    await run(maker, makerAccount, leverage);
    await run(trader, account, leverage);
    const equity = async () => (await sim.accountSummary(account)).value.equity;

    // Nothing filled yet: the value is the one point now, the P&L zero from the range's start.
    const empty = (await sim.accountHistory(account, 'day')).value;
    expect(empty).toEqual({
      range: 'day',
      asset: 'USDC',
      accountValue: { known: true, value: [{ at: new Date(now), value: a('1000') }] },
      pnl: {
        known: true,
        value: [
          { at: new Date(now - DAY), value: ZERO },
          { at: new Date(now), value: ZERO },
        ],
      },
    });

    // Opens a long of 2 at 100, then two days later closes it at 110.
    const openedAt = now;
    expect(await run(maker, makerAccount, order('sell', '100', 'maker:history:ask'))).toMatchObject({ accepted: true });
    expect(await run(trader, account, order('buy', '100', 'order:history:open'))).toMatchObject({ accepted: true });
    const valueAfterOpen = await equity();
    now += 2 * DAY;
    const closedAt = now;
    expect(await run(maker, makerAccount, order('buy', '110', 'maker:history:bid'))).toMatchObject({ accepted: true });
    expect(await run(trader, account, order('sell', '110', 'order:history:close', true))).toMatchObject({ accepted: true });
    const valueAfterClose = await equity();
    now += 1000;

    const fills = (await sim.fills(account, new Date(0))).value;
    expect(fills.map((f) => f.realisedPnl)).toEqual([null, a('20')]);
    const net = (f: (typeof fills)[number]) => sub(f.realisedPnl ?? ZERO, add(f.venueFee, f.builderFee));
    const total = add(net(fills[0]!), net(fills[1]!));

    const all = (await sim.accountHistory(account, 'all')).value;
    expect(all.accountValue).toEqual({
      known: true,
      value: [
        { at: new Date(openedAt), value: valueAfterOpen },
        { at: new Date(closedAt), value: valueAfterClose },
        { at: new Date(now), value: valueAfterClose },
      ],
    });
    expect(all.pnl).toEqual({
      known: true,
      value: [
        { at: new Date(openedAt), value: net(fills[0]!) },
        { at: new Date(closedAt), value: total },
        { at: new Date(now), value: total },
      ],
    });
    // The account value moved by exactly the P&L: nothing came in or went out between the fills.
    expect(sub(valueAfterClose, a('1000'))).toBe(total);

    // The day leaves out the opening fill: its value is led by the value then, its P&L only the close.
    const day = (await sim.accountHistory(account, 'day')).value;
    expect(day.accountValue).toEqual({
      known: true,
      value: [
        { at: new Date(now - DAY), value: valueAfterOpen },
        { at: new Date(closedAt), value: valueAfterClose },
        { at: new Date(now), value: valueAfterClose },
      ],
    });
    expect(day.pnl).toEqual({
      known: true,
      value: [
        { at: new Date(now - DAY), value: ZERO },
        { at: new Date(closedAt), value: net(fills[1]!) },
        { at: new Date(now), value: net(fills[1]!) },
      ],
    });
  });
});
