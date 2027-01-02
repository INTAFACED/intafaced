/**
 * Money that leaves a made wallet on a real network. Nothing does without the lock on real money (packages/real-money-lock): two founders sign which build,
 * for whom, how much at once and in a day. So every amount has to be known in dollars, and for now that is Circle's dollar, paid to one address. What only
 * takes something away, and moves nothing, asks nobody.
 */
import { toAmount } from '@intafaced/money-contract';
import { compare, formatAmount, parseAmount, add, ZERO, type Amount } from '@intafaced/money-math';
import {
  countedBefore,
  type CountedBefore,
  RealMoneyRefusedError,
  TALLY_WINDOW_MS,
  type RealMoneyLock,
  type RealMoneyMove,
  type Tally,
} from '@intafaced/real-money-lock';
import type { Sql, TransactionSql } from 'postgres';
import { decodeFunctionData, encodeFunctionData, erc20Abi, keccak256, stringToHex, type Address, type Hex } from 'viem';
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';

export type SendLock = Pick<RealMoneyLock, 'check' | 'take'>;

/** External: https://developers.circle.com/stablecoins/usdc-contract-addresses, read on 1 January 2027. Each has six decimals. */
const REAL_DOLLARS: Readonly<Record<number, Address>> = {
  1: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  10: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',
  137: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',
  999: '0xb88339CB7199b77E23DB6E890353E22632Ba630f',
  8_453: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  42_161: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
  43_114: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
};

interface Sent {
  readonly chainId: number;
  readonly to: Address;
  readonly value: bigint;
  readonly data: Hex;
}
/** Null: nobody here knows what it is worth, and then the lock refuses it. */
function dollarsOf({ chainId, to, value, data }: Sent): Amount | null {
  if (value !== 0n || REAL_DOLLARS[chainId]?.toLowerCase() !== to.toLowerCase()) return null;
  try {
    const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data });
    // Written the one way that it is written. Whatever stands beside it, nobody would have read.
    if (functionName !== 'transfer' || encodeFunctionData({ abi: erc20Abi, functionName, args }) !== data.toLowerCase()) return null;
    return parseAmount(toAmount(args[1]));
  } catch {
    return null;
  }
}
/** Its key is the same for every try of one payment: also with a higher fee, which takes the place of the one before. */
export const moveOf = (wallet: Address, nonce: number, sent: Sent): RealMoneyMove => ({
  purpose: 'send',
  key: `${sent.chainId}:${wallet.toLowerCase()}:${nonce}:${keccak256(stringToHex(callWords(sent)))}`,
  account: wallet,
  usd: dollarsOf(sent),
});

/** In our database, so that a restart forgets nothing and two of our services never both take the last room. */
export class PostgresTally implements Tally {
  constructor(private readonly sql: Sql) {}

  async take(entry: Parameters<Tally['take']>[0], atMost: Amount): Promise<boolean> {
    return this.inTurn(async (sql) => {
      const before = await this.before(sql, entry);
      if (before === 'counted') return false;
      await this.hasRoom(sql, entry, atMost);
      await sql`
        INSERT INTO protocol.real_money_taken (purpose, key, account, usd, at_ms)
        VALUES (${entry.purpose}, ${entry.key}, ${entry.account}, ${formatAmount(entry.usd)}, ${entry.atMs})
        ON CONFLICT (purpose, key) DO UPDATE SET at_ms = excluded.at_ms`;
      return before === 'never';
    });
  }
  async fits(entry: Parameters<Tally['take']>[0], atMost: Amount): Promise<void> {
    await this.inTurn(async (sql) => {
      if ((await this.before(sql, entry)) !== 'counted') await this.hasRoom(sql, entry, atMost);
    });
  }
  async giveBack({ purpose, key }: { purpose: string; key: string }): Promise<void> {
    await this.inTurn(async (sql) => void (await sql`DELETE FROM protocol.real_money_taken WHERE purpose = ${purpose} AND key = ${key}`));
  }
  async counted({ purpose, key }: { purpose: string; key: string }): Promise<boolean> {
    return this.inTurn(
      async (sql) => (await sql`SELECT 1 FROM protocol.real_money_taken WHERE purpose = ${purpose} AND key = ${key}`).length > 0,
    );
  }

  private async before(sql: TransactionSql, entry: Parameters<Tally['take']>[0]): Promise<CountedBefore> {
    const [row] = await sql<{ account: string; usd: string; at_ms: string }[]>`
      SELECT account, usd::text, at_ms::text FROM protocol.real_money_taken WHERE purpose = ${entry.purpose} AND key = ${entry.key}`;
    return countedBefore(row ? { account: row.account, usd: parseAmount(row.usd), atMs: Number(row.at_ms) } : null, entry);
  }
  private async hasRoom(sql: TransactionSql, { purpose, usd, atMs }: Parameters<Tally['take']>[0], atMost: Amount): Promise<void> {
    const rows = await sql<{ usd: string }[]>`
      SELECT usd::text FROM protocol.real_money_taken WHERE purpose = ${purpose} AND at_ms > ${atMs - TALLY_WINDOW_MS}`;
    const before = rows.reduce((sum, row) => add(sum, parseAmount(row.usd)), ZERO);
    if (compare(add(before, usd), atMost) > 0)
      throw new RealMoneyRefusedError('day_total_reached', `${formatAmount(before)} of ${formatAmount(atMost)} USD is taken`);
  }
  private async inTurn<T>(work: (sql: TransactionSql) => Promise<T>): Promise<T> {
    try {
      const said = await this.sql.begin(async (sql) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext('protocol.real_money_taken'))`;
        const is = await work(sql);
        return () => is;
      });
      return said();
    } catch (error) {
      if (error instanceof RealMoneyRefusedError) throw error;
      throw new RealMoneyRefusedError('tally_unreadable', error instanceof Error ? error.message : String(error));
    }
  }
}
