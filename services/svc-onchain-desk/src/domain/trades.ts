import type { TradesView } from '@intafaced/onchain-desk-contract';
import { getAddress, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import { tokenAt } from '../chain/network.js';
import { readCursor } from '../chain/scanner.js';
import { wire } from '../money.js';
import { storedAccount } from './plans.js';

/** Somebody who buys every day has this many after years. An answer that leaves older ones out says so. */
const MOST = 1_000;

interface Row {
  readonly uid: Hex;
  readonly sell_token: Address;
  readonly buy_token: Address;
  readonly sold: string;
  readonly bought: string;
  readonly block_number: bigint;
  readonly block_time: bigint | null;
  readonly tx_hash: Hex;
}

/**
 * Everything that traded for this wallet, out of our own tables, so a network that is slow holds nothing up. Of its order account only what belongs to an
 * order of ours: such a one pays the wallet, and what another app made there may pay anybody. What our practice network gave the wallet, it says itself.
 */
export async function tradesOf(app: App, wallet: Address): Promise<TradesView> {
  // Read first: a trade that comes in between is then called open to change, and never the other way round.
  const cursor = await readCursor(app.sql);
  const [account, given] = await Promise.all([storedAccount(app, wallet), app.practice?.past(wallet)]);
  const rows = await app.sql<Row[]>`
    SELECT f.uid, f.sell_token, f.buy_token, f.sold::text AS sold, f.bought::text AS bought, f.block_number, f.block_time, f.tx_hash FROM fills f
    WHERE EXISTS (SELECT 1 FROM signed_orders o WHERE o.uid = f.uid AND o.wallet = ${wallet})
      OR (f.owner = ${account ?? ''} AND EXISTS (
        SELECT 1 FROM plans p WHERE p.account = f.owner AND (
          EXISTS (SELECT 1 FROM offers o WHERE o.account = f.owner AND o.digest = f.digest AND o.plan = p.plan)
          OR EXISTS (SELECT 1 FROM fundings g JOIN schedules s ON s.schedule = g.schedule WHERE g.digest = f.digest AND s.account = f.owner AND s.plan = p.plan))))
    ORDER BY f.block_number DESC, f.log_index DESC LIMIT ${MOST + 1}`;
  return {
    wallet: getAddress(wallet),
    trades: rows.slice(0, MOST).flatMap((row) => {
      const [sell, buy] = [tokenAt(row.sell_token), tokenAt(row.buy_token)];
      if (!sell || !buy) return [];
      return [
        {
          uid: row.uid,
          sellToken: sell.address,
          buyToken: buy.address,
          sold: wire(sell, BigInt(row.sold)),
          bought: wire(buy, BigInt(row.bought)),
          at: row.block_time === null ? null : Number(row.block_time),
          transaction: row.tx_hash,
          block: row.block_number.toString(),
          settled: cursor !== null && row.block_number <= cursor.final,
        },
      ];
    }),
    more: rows.length > MOST,
    ...(given === undefined ? {} : { given }),
  };
}
