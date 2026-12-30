import type { OutcomeView } from '@intafaced/onchain-desk-contract';
import { isHex, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import { lower } from '../chain/chain.js';
import { Refusal } from '../errors.js';
import { isTaken, readOrder } from './orders.js';

const SIGNED = /^0x[0-9a-f]{112}$/;
const PLAN = /^0x[0-9a-f]{64}$/;

const notAKey = () => new Refusal('onchain_desk.key_invalid', 'That is not the number of an order of this wallet.');

/** What became of an order whose answer got lost, by its own number. The wallet has been shown to be the asker's. */
export async function outcomeOf(app: App, wallet: Address, text: string): Promise<OutcomeView> {
  if (!isHex(text)) throw notAKey();
  const key = lower(text);
  // A signed order carries its owner in its number, after the 32 bytes of its hash.
  if (SIGNED.test(key) && `0x${key.slice(66, 106)}` === wallet) return signedOutcome(app, key);
  if (PLAN.test(key)) return { key, outcome: await planOutcome(app, wallet, key), order: null };
  throw notAKey();
}

async function signedOutcome(app: App, key: Hex): Promise<OutcomeView> {
  // Asked first: it may be written down between the two questions, and never the other way round.
  const onItsWay = isTaken(key);
  const order = await readOrder(app, key).catch((err: unknown) => {
    if (err instanceof Refusal && err.code === 'onchain_desk.order_not_found') return null;
    throw err;
  });
  if (order === null) return { key, outcome: onItsWay ? 'not_certain' : 'not_placed', order };
  // We have it and hand it to CoW until CoW says yes or no. It never has to be sent to us again. One that CoW refused can still trade for as long as
  // its signature counts, so until then it is there like any other.
  const outcome = order.state === 'stored' ? 'not_certain' : order.state === 'refused' && !order.mayStillTrade ? 'not_placed' : 'placed';
  return { key, outcome, order };
}

/** The wallet starts these itself, so the network is asked, and whether the wallet has a transaction that no block holds yet. */
async function planOutcome(app: App, wallet: Address, plan: Hex): Promise<OutcomeView['outcome']> {
  const known = async () => {
    const [row] = await app.sql`
      SELECT 1 FROM plans p JOIN schedules s ON s.account = p.account AND s.plan = p.plan WHERE p.plan = ${plan} AND s.wallet = ${wallet}`;
    return row !== undefined;
  };
  if (await known()) return 'placed';
  try {
    const account = await app.chain.accountOf(wallet);
    const waits = await app.chain.sendsNow(wallet);
    const head = await app.chain.current();
    if (await app.chain.planAgreed(account, plan, head.hash)) return 'placed';
    return waits ? 'not_certain' : 'not_placed';
  } catch {
    return 'not_certain';
  }
}
