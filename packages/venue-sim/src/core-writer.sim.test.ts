import { describe, expect, it } from 'vitest';
import { encodeAbiParameters } from 'viem';
import { decodeCoreWriterAction, payEvmCredits, takeCoreWriterLogs, type CoreWriterLog, type EvmCreditPayer } from './core-writer.js';
import { TestVenueSimulator, USDC_SYSTEM_ADDRESS } from './simulator.js';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';

/**
 * J-wallet-27 #4 at the venue: a contract's CoreWriter action 9 (add API wallet) approves a trading key on the contract's own
 * account, as HyperCore takes it, once per log; a key approved under the name in use replaces the one before it, which is
 * never approved again; anything else is skipped and changes nothing. Every figure is the simulator's own record (TEST).
 */

const AT = new Date(Date.UTC(2026, 11, 6, 8, 0, 0));
const CONTRACT = '0x00000000000000000000000000000000000c0de1';
const KEY_1 = '0x00000000000000000000000000000000000000a1';
const KEY_2 = '0x00000000000000000000000000000000000000a2';
const until = (hours: number) => AT.getTime() + hours * 3_600_000;
const addApiWallet = (agent: string, name: string, version = '01', action = '000009') =>
  `0x${version}${action}${encodeAbiParameters([{ type: 'address' }, { type: 'string' }], [agent as `0x${string}`, name]).slice(2)}`;
let n = 0;
const logOf = (data: string, user = CONTRACT): CoreWriterLog => ({
  transactionHash: `0x${(++n).toString(16).padStart(64, '0')}`,
  logIndex: 0,
  user,
  data,
});

function venue() {
  const sim = new TestVenueSimulator({ clock: () => AT, markets: [] });
  const account = { venueId: sim.venue.id, owner: CONTRACT, subAccount: null };
  return { sim, agents: async () => (await sim.agents(account)).value };
}

describe('the TEST venue takes a contract’s CoreWriter action (J-wallet-27 #4)', () => {
  it('reads action 9 as Hyperliquid encodes it, and nothing else', () => {
    expect(decodeCoreWriterAction(addApiWallet(KEY_1, `pq-trading valid_until ${until(8)}`))).toEqual({
      kind: 'add_api_wallet',
      agent: KEY_1,
      name: `pq-trading valid_until ${until(8)}`,
    });
    expect(decodeCoreWriterAction(addApiWallet(KEY_1, 'x', '02'))).toBeNull();
    expect(decodeCoreWriterAction(addApiWallet(KEY_1, 'x', '01', '00000a'))).toBeNull();
    expect(decodeCoreWriterAction('0x01000009')).toBeNull();
    expect(decodeCoreWriterAction('nothex')).toBeNull();
  });

  it('approves the key on the contract’s own account with the expiry its name carries, once per log', async () => {
    const { sim, agents } = venue();
    const log = logOf(addApiWallet(KEY_1, `pq-trading valid_until ${until(8)}`));
    expect(takeCoreWriterLogs(sim, [log]).taken).toHaveLength(1);
    expect(await agents()).toEqual([{ address: KEY_1, name: 'pq-trading', validUntil: new Date(until(8)) }]);
    expect(takeCoreWriterLogs(sim, [log])).toEqual({ taken: [], skipped: [] });
    expect(await agents()).toHaveLength(1);
  });

  it('a new key under the same name replaces the old one, which is never approved again', async () => {
    const { sim, agents } = venue();
    takeCoreWriterLogs(sim, [logOf(addApiWallet(KEY_1, `pq-trading valid_until ${until(8)}`))]);
    takeCoreWriterLogs(sim, [logOf(addApiWallet(KEY_2, `pq-trading valid_until ${until(8)}`))]);
    expect((await agents()).map((a) => a.address)).toEqual([KEY_2]);
    const again = takeCoreWriterLogs(sim, [logOf(addApiWallet(KEY_1, `pq-trading valid_until ${until(9)}`))]);
    expect(again.taken).toEqual([]);
    expect(again.skipped[0]?.reason).toMatch(/never approved again/);
    expect((await agents()).map((a) => a.address)).toEqual([KEY_2]);
  });

  it('skips an expiry in the past or past 180 days, another action, and a removed log; nothing changes', async () => {
    const { sim, agents } = venue();
    const out = takeCoreWriterLogs(sim, [
      logOf(addApiWallet(KEY_1, `pq-trading valid_until ${until(-1)}`)),
      logOf(addApiWallet(KEY_1, `pq-trading valid_until ${until(181 * 24)}`)),
      logOf(addApiWallet(KEY_1, 'x', '01', '000007')),
      { ...logOf(addApiWallet(KEY_1, `pq-trading valid_until ${until(8)}`)), removed: true },
    ]);
    expect(out.taken).toEqual([]);
    expect(out.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/in the future/),
      expect.stringMatching(/180 days/),
      'not an action the TEST venue takes',
    ]);
    expect(await agents()).toEqual([]);
  });
});

/**
 * J-wallet-27 #6 at the venue: a contract's CoreWriter action 6 (spot send) sends the venue's USDC from the contract's own
 * account to another address, once per log; a send that opens the destination's account costs the sender the venue's
 * one-time fee on top (TEST); anything it cannot cover, or that is not USDC, is skipped and moves nothing.
 */
describe('the TEST venue takes a contract’s CoreWriter spot send (J-wallet-27 #6)', () => {
  const TO = '0x00000000000000000000000000000000000000b2';
  const spotSend = (to: string, token: bigint, wei: bigint) =>
    `0x01000006${encodeAbiParameters([{ type: 'address' }, { type: 'uint64' }, { type: 'uint64' }], [to as `0x${string}`, token, wei]).slice(2)}`;
  const USDC = (whole: bigint) => whole * 10n ** 8n;

  function funded(amount: string) {
    const sim = new TestVenueSimulator({ clock: () => AT, markets: [] });
    const from = { venueId: sim.venue.id, owner: CONTRACT, subAccount: null };
    const to = { venueId: sim.venue.id, owner: TO, subAccount: null };
    sim.deposit(from, 'USDC', parseAmount(amount), 'TEST-fund');
    const usdc = async (account: typeof from) => {
      const row = (await sim.balances(account)).value.find((b) => b.asset === 'USDC');
      return row ? formatAmount(row.free) : '0';
    };
    return { sim, from, to, usdc };
  }

  it('reads action 6 as Hyperliquid encodes it', () => {
    expect(decodeCoreWriterAction(spotSend(TO, 0n, USDC(20n)))).toEqual({
      kind: 'spot_send',
      destination: TO,
      token: '0',
      wei: '2000000000',
    });
    expect(decodeCoreWriterAction('0x01000006')).toBeNull();
  });

  it('sends 20 USDC to an address that never held anything: it gets all 20, the sender pays 20 and the 1 USDC fee, once per log', async () => {
    const { sim, from, to, usdc } = funded('99');
    const log = logOf(spotSend(TO, 0n, USDC(20n)));
    expect(takeCoreWriterLogs(sim, [log]).taken).toHaveLength(1);
    expect(await usdc(from)).toBe('78');
    expect(await usdc(to)).toBe('20');
    const [departure] = (await sim.departures(from)).value;
    expect(departure).toMatchObject({ kind: 'transfer_out', asset: 'USDC', destination: TO, leftAt: AT });
    expect(formatAmount(departure!.amount)).toBe('20');
    expect(formatAmount(departure!.accountFee!)).toBe('1');
    const [arrival] = (await sim.arrivals(to)).value;
    expect(arrival).toMatchObject({ kind: 'transfer_in', asset: 'USDC' });
    expect(formatAmount(arrival!.amount)).toBe('20');
    // The same log read again moves nothing more.
    expect(takeCoreWriterLogs(sim, [log])).toEqual({ taken: [], skipped: [] });
    expect(await usdc(from)).toBe('78');

    // A second send to the same, now open, address costs no fee.
    takeCoreWriterLogs(sim, [logOf(spotSend(TO, 0n, USDC(5n)))]);
    expect(await usdc(from)).toBe('73');
    const second = (await sim.departures(from)).value[1];
    expect(formatAmount(second!.amount)).toBe('5');
    expect(second!.accountFee).toBeUndefined();
  });

  it('skips a send it can’t cover with its fee, a token other than USDC, and a send to itself; nothing moves', async () => {
    const { sim, from, to, usdc } = funded('20');
    const out = takeCoreWriterLogs(sim, [
      logOf(spotSend(TO, 0n, USDC(20n))),
      logOf(spotSend(TO, 1n, USDC(1n))),
      logOf(spotSend(CONTRACT, 0n, USDC(1n))),
    ]);
    expect(out.taken).toEqual([]);
    expect(out.skipped.map((s) => s.reason)).toEqual([
      expect.stringMatching(/does not cover the send of 20 and the account fee of 1/),
      expect.stringMatching(/only USDC/),
      expect.stringMatching(/another address/),
    ]);
    expect(await usdc(from)).toBe('20');
    expect(await usdc(to)).toBe('0');
    expect((await sim.departures(from)).value).toEqual([]);
  });
});

/**
 * J-wallet-27 #9 at the venue: a contract's spot send to the USDC system address moves its USDC to its own address on the
 * HyperEVM, as HyperCore does: no account is opened, so no fee; the venue's record is a departure to the system address;
 * the credit there is owed until the TEST chain side pays it, once.
 */
describe('the TEST venue moves a contract’s USDC to its own HyperEVM address (J-wallet-27 #9)', () => {
  const spotSend = (to: string, wei: bigint) =>
    `0x01000006${encodeAbiParameters([{ type: 'address' }, { type: 'uint64' }, { type: 'uint64' }], [to as `0x${string}`, 0n, wei]).slice(2)}`;
  const USDC = (whole: bigint) => whole * 10n ** 8n;

  function funded(amount: string) {
    const sim = new TestVenueSimulator({ clock: () => AT, markets: [] });
    const from = { venueId: sim.venue.id, owner: CONTRACT, subAccount: null };
    sim.deposit(from, 'USDC', parseAmount(amount), 'TEST-fund');
    const usdc = async () => {
      const row = (await sim.balances(from)).value.find((b) => b.asset === 'USDC');
      return row ? formatAmount(row.free) : '0';
    };
    return { sim, from, usdc };
  }

  /** A TEST chain that records every transfer and answers each receipt as told. */
  function chain(receipts: Array<boolean | null> = []) {
    const transfers: Array<{ to: string; units: bigint; hash: string }> = [];
    const payer: EvmCreditPayer = {
      async send(to, units) {
        const hash = `0x${(transfers.length + 1).toString(16).padStart(64, '0')}`;
        transfers.push({ to, units, hash });
        return hash;
      },
      async receipt() {
        return receipts.length ? (receipts.shift() as boolean | null) : true;
      },
    };
    return { transfers, payer };
  }

  it('takes 10 USDC out of the venue account with no fee, names the system address, and owes the contract 10 on the HyperEVM, once per log', async () => {
    const { sim, from, usdc } = funded('73');
    const log = logOf(spotSend(USDC_SYSTEM_ADDRESS, USDC(10n)));
    expect(takeCoreWriterLogs(sim, [log]).taken).toHaveLength(1);
    expect(await usdc()).toBe('63');
    const [departure] = (await sim.departures(from)).value;
    expect(departure).toMatchObject({ kind: 'transfer_out', asset: 'USDC', destination: USDC_SYSTEM_ADDRESS });
    expect(formatAmount(departure!.amount)).toBe('10');
    expect(departure!.accountFee).toBeUndefined();
    expect(sim.evmCreditsOwed()).toEqual([{ ref: expect.any(String), to: CONTRACT, amount: parseAmount('10'), txHash: null }]);
    expect(takeCoreWriterLogs(sim, [log])).toEqual({ taken: [], skipped: [] });
    expect(await usdc()).toBe('63');
    expect(sim.evmCreditsOwed()).toHaveLength(1);
  });

  it('skips a move it can’t cover; nothing moves and nothing is owed', async () => {
    const { sim, from, usdc } = funded('5');
    const out = takeCoreWriterLogs(sim, [logOf(spotSend(USDC_SYSTEM_ADDRESS, USDC(10n)))]);
    expect(out.skipped[0]?.reason).toMatch(/does not cover the move of 10/);
    expect(await usdc()).toBe('5');
    expect((await sim.departures(from)).value).toEqual([]);
    expect(sim.evmCreditsOwed()).toEqual([]);
  });

  it('pays the move on the HyperEVM once, in the token’s own decimals; a slow receipt is waited on, a reverted one sent again', async () => {
    const { sim } = funded('73');
    takeCoreWriterLogs(sim, [logOf(spotSend(USDC_SYSTEM_ADDRESS, USDC(10n)))]);
    const { transfers, payer } = chain([null, false, true]);
    const sent = new Map<string, string>();
    // No receipt yet: sent once, still owed.
    expect(await payEvmCredits({ sim, payer, decimals: 6, sent })).toEqual([]);
    expect(transfers).toEqual([{ to: CONTRACT, units: 10_000_000n, hash: expect.any(String) }]);
    // Reverted: still owed, and the next pass sends it again.
    expect(await payEvmCredits({ sim, payer, decimals: 6, sent })).toEqual([]);
    expect(transfers).toHaveLength(1);
    const [paid] = [await payEvmCredits({ sim, payer, decimals: 6, sent })];
    expect(transfers).toHaveLength(2);
    expect(paid).toHaveLength(1);
    expect(sim.evmCreditsOwed()).toEqual([]);
    // Paid: nothing more is sent.
    expect(await payEvmCredits({ sim, payer, decimals: 6, sent })).toEqual([]);
    expect(transfers).toHaveLength(2);
  });
});
