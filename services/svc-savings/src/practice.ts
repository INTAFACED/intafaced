import { setTimeout as pause } from 'node:timers/promises';
import { messageOf } from '@intafaced/feature-kit';
import { PRACTICE_POOL_ABI, PRACTICE_PRICE_ABI, practicePoolPlace, PRICE_PLACE } from '@intafaced/savings-pool';
import { encodeFunctionData, maxUint256, parseAbi, type Address, type Hex, type PrivateKeyAccount } from 'viem';
import type { App } from './app.js';
import type { PersonRow } from './db.js';
import type { Call } from './sender.js';

const TOKEN = parseAbi(['function mint(address to, uint256 amount)', 'function approve(address spender, uint256 amount) returns (bool)']);
/** What lies in each practice pool beside the person's own, so that their money is one saver's among others. TEST values, all of them. */
const HOUSE = 100_000_000_000n;
/** For a year, in hundredths of a percent. */
const BORROW_RATE = 500n;
/** So much of the pool is lent out on an ordinary day, in percent. */
const LENT = 66n;
const MONTHS = 12n;
/** Interest smaller than a tenth of a cent waits for the rest of it. */
const WORTH_PAYING = 1_000n;
const LOOKED_AT_MS = 15 * 60_000;
const GAS = 3_000_000n;
/** What a dollar trades at there, in hundred-millionths, as long as nobody says something else. Said anew before it is too old. */
const ONE = 100_000_000n;
const PRICE_SAID_EVERY_S = 12n * 3_600n;
/** Unknown to the network for so long, it isn't on its way any more. */
const FORGOTTEN_MS = 2_000;
/** A pool keeps up to a millionth of a dollar of what goes in, and a cent seems to be missing until interest makes up for it. A real one earns every second,
 *  so ours is paid this soon after money went in. By then the borrower owes enough to pay. */
const SOON_MS = 12_000;

const pool = (functionName: 'borrow' | 'repay' | 'payAhead' | 'loseLoan' | 'setBorrowRate', amount: bigint): Hex =>
  encodeFunctionData({ abi: PRACTICE_POOL_ABI, functionName, args: [amount] });

/**
 * PRACTICE ONLY: the one who borrows from the practice pools, pays interest for it, and has a bad day when somebody wants to see one. Each person's pool is
 * made here the first time they look. Its dollars are test dollars that anybody can make.
 */
export class Practice {
  private readonly paidAt = new Map<Address, number>();
  constructor(
    private readonly app: App,
    private readonly borrower: PrivateKeyAccount,
  ) {}

  /** On a practice network nothing trades, so somebody has to say it. */
  private async sayPrice(): Promise<void> {
    const { network } = this.app;
    const at = PRICE_PLACE.address;
    const say = (price: bigint): Call => ({
      to: at,
      data: encodeFunctionData({ abi: PRACTICE_PRICE_ABI, functionName: 'say', args: [price] }),
    });
    if (!(await network.isThere(at))) return this.send([network.making(PRICE_PLACE), say(ONE)]);
    const [[, price, , since], now] = await Promise.all([
      network.client.readContract({ address: at, abi: PRACTICE_PRICE_ABI, functionName: 'latestRoundData' }),
      network.newest(),
    ]);
    if (now.time - since >= PRICE_SAID_EVERY_S) await this.send([say(since === 0n ? ONE : price)]);
  }

  async tend(): Promise<void> {
    await this.sayPrice().catch((err: unknown) =>
      this.app.log.warn({ err: messageOf(err) }, 'what a dollar trades at could not be said on the practice network'),
    );
    const people = await this.app.sql<(PersonRow & { seen_at: Date; uses: boolean; went_in: Date | null })[]>`
      SELECT p.*, EXISTS (SELECT 1 FROM plans WHERE user_id = p.user_id AND signature IS NOT NULL) AS uses,
        (SELECT max(sent_at) FROM moves WHERE user_id = p.user_id AND way = 'in') AS went_in FROM people p ORDER BY seen_at DESC`;
    for (const person of people) {
      const isLooking = Date.now() - person.seen_at.getTime() < LOOKED_AT_MS;
      const every = isLooking ? 60_000 : person.uses ? 60 * 60_000 : Infinity;
      const paidAt = this.paidAt.get(person.pool) ?? 0;
      const soon = (person.went_in?.getTime() ?? Infinity) + SOON_MS;
      const isDue = Date.now() - paidAt >= every || (isLooking && paidAt < soon && Date.now() >= soon);
      if (person.made && person.to_do === null && !isLooking && !isDue) continue;
      try {
        await this.look(person, isDue);
      } catch (err) {
        this.app.log.warn({ err: messageOf(err), pool: person.pool }, 'a practice pool could not be looked after');
      }
    }
  }

  private async look(person: PersonRow, isDue: boolean): Promise<void> {
    const { network, sql } = this.app;
    const at: Address = person.pool;
    const token = network.at.token;
    const make = (amount: bigint): Call => ({
      to: token,
      data: encodeFunctionData({ abi: TOKEN, functionName: 'mint', args: [this.borrower.address, amount] }),
    });
    const ask = { address: at, abi: PRACTICE_POOL_ABI } as const;
    const read = network.client;
    const toBegin: Call[] = [
      make(HOUSE),
      { to: token, data: encodeFunctionData({ abi: TOKEN, functionName: 'approve', args: [at, maxUint256] }) },
      { to: at, data: encodeFunctionData({ abi: PRACTICE_POOL_ABI, functionName: 'deposit', args: [HOUSE, this.borrower.address] }) },
      { to: at, data: pool('setBorrowRate', BORROW_RATE) },
    ];
    if (await network.isThere(at)) {
      // Made before our books began, so what happened in it isn't in them. Then everything is counted from the start.
      if (!person.made) await sql`DELETE FROM counted`;
      // The network can have kept the pool and forgotten the rest. Then nobody else's money is in it, and what is lent out of it is the person's own.
      const [house, rate] = await Promise.all([
        read.readContract({ ...ask, functionName: 'balanceOf', args: [this.borrower.address] }),
        read.readContract({ ...ask, functionName: 'borrowRateBps' }),
      ]);
      const missing = house === 0n ? toBegin : rate === 0n ? toBegin.slice(-1) : [];
      if (missing.length > 0) await this.send(missing);
    } else await this.send([network.making(practicePoolPlace(token, this.borrower.address, person.user_id)), ...toBegin]);
    const [cash, lent, owed] = await Promise.all([
      read.readContract({ ...ask, functionName: 'cash' }),
      read.readContract({ ...ask, functionName: 'lent' }),
      read.readContract({ ...ask, functionName: 'interestOwed' }),
    ]);
    const calls: Call[] = [];
    let now = lent;
    if (isDue && owed >= WORTH_PAYING) {
      // By the time it is in a block a little more is owed.
      calls.push(make(owed * 2n), { to: at, data: encodeFunctionData({ abi: PRACTICE_POOL_ABI, functionName: 'payInterest' }) });
    }
    if (person.to_do !== null) {
      // Forgotten first: a crash here means that nothing happens, and never twice.
      await sql`UPDATE people SET to_do = NULL WHERE user_id = ${person.user_id}`;
      if (person.to_do === 'month') {
        const month = (lent * BORROW_RATE) / 10_000n / MONTHS;
        calls.push(make(month), { to: at, data: pool('payAhead', month) });
      } else {
        calls.push({ to: at, data: pool('loseLoan', lent / 20n) });
        now -= lent / 20n;
      }
    }
    const target = person.day === 'dry' ? cash + now : ((cash + now) * LENT) / 100n;
    const off = target > now ? target - now : now - target;
    // On a dry day the borrower takes the last cent. On others a little more or less makes no difference.
    if (person.day === 'dry' ? off > 0n : off * 50n > cash + now)
      calls.push(...(target > now ? [{ to: at, data: pool('borrow', off) }] : [make(off), { to: at, data: pool('repay', off) }]));
    if (calls.length > 0) await this.send(calls);
    if (isDue) this.paidAt.set(at, Date.now());
    if (!person.made) await sql`UPDATE people SET made = true WHERE user_id = ${person.user_id}`;
    if (calls.length > 0) this.app.hurry();
  }

  /** One after the other, each building on the one before it, until the last is in a block. */
  private async send(calls: readonly Call[]): Promise<void> {
    const { client, at } = this.app.network;
    const [fees, first] = await Promise.all([
      client.estimateFeesPerGas(),
      client.getTransactionCount({ address: this.borrower.address, blockTag: 'pending' }),
    ]);
    const hashes: Hex[] = [];
    for (const [i, call] of calls.entries()) {
      const raw = await this.borrower.signTransaction({
        type: 'eip1559',
        chainId: at.chainId,
        ...call,
        nonce: first + i,
        gas: GAS,
        maxFeePerGas: fees.maxFeePerGas * 2n,
        maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      });
      hashes.push(await client.sendRawTransaction({ serializedTransaction: raw }));
    }
    for (const hash of hashes) if ((await this.landed(hash)) !== 'success') throw new Error('the practice borrower was refused');
  }
  /** One that the network has forgotten isn't waited for: the next round sends what is still to do, and everybody else's pool waits for this one. */
  private async landed(hash: Hex): Promise<'success' | 'reverted'> {
    const { network } = this.app;
    const began = Date.now();
    for (let known = began; ; await pause(100)) {
      const receipt = await network.receipt(hash);
      if (receipt !== null) return receipt.status;
      const now = Date.now();
      if (await network.client.getTransaction({ hash }).catch(() => null)) known = now;
      if (now - known >= FORGOTTEN_MS || now - began >= 30_000) throw new Error('the network didn’t take what the practice borrower sent');
    }
  }
}
