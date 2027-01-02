import { endsPlainly } from '@intafaced/feature-kit';
import { isAddress, type Address, type Hex } from 'viem';
import { Chain, lower, type Header } from './chain/chain.js';
import { CHAIN, FINAL_SECONDS } from './chain/network.js';
import { OrderBook } from './cow/order-book.js';
import { endOf, planId, readTerms } from './cow/plan.js';
import { orderBookUrl } from './env.js';
import { reasonOf } from './errors.js';
import { Reports } from './chain/reports.js';
import { firstBlock, wayTo, type Headers, type Way } from './chain/way.js';
import { Relay, type RelayedPlan } from './relay/relay.js';

/**
 * The relay by itself. It needs a node and nothing else: no database, no key, no account with us. Anybody who has a repeated or stop
 * order can run it, so that the order goes on when this desk is gone.
 *
 *   RELAY_RPC_URL=... RELAY_FROM_BLOCK=... npm run relay
 *
 * RELAY_OLD_REPEAT_ORDERS takes the addresses of earlier versions of our contract for repeated orders, with commas between them.
 */
const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`onchain_desk.setting_missing: set ${name}`);
  return value;
};
const optional = (name: string, otherwise: string): string => process.env[name]?.trim() || otherwise;

function whole(name: string, { otherwise, least, most }: { otherwise: number; least: number; most: number }): number {
  const text = optional(name, String(otherwise));
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < least || value > most)
    throw new Error(`onchain_desk.setting_invalid: ${name} must be a whole number from ${least} to ${most}`);
  return value;
}

function addressIn(name: string, text: string): Address {
  if (!isAddress(text, { strict: false })) throw new Error(`onchain_desk.setting_invalid: ${name} is not an address`);
  return lower(text);
}

endsPlainly();
const earlier = optional('RELAY_OLD_REPEAT_ORDERS', '')
  .split(',')
  .map((text) => text.trim())
  .filter((text) => text !== '')
  .map((text) => addressIn('RELAY_OLD_REPEAT_ORDERS', text));
const chain = new Chain(need('RELAY_RPC_URL'), 1_000);
const { all: repeatOrders } = await chain.checkAtBoot(earlier);
const book = new OrderBook(orderBookUrl(optional('RELAY_ORDER_BOOK_URL', 'https://api.cow.fi/sepolia')));
/** Set it to look after one wallet only. */
const only = process.env.RELAY_WALLET?.trim() ? addressIn('RELAY_WALLET', need('RELAY_WALLET')) : null;
const account = only === null ? null : await chain.accountOf(only);
const pollMs = whole('RELAY_POLL_MS', { otherwise: 12_000, least: 50, most: 600_000 });

const say = (level: string) => (data: object, message: string) =>
  void process.stdout.write(`${JSON.stringify({ level, ...data, message })}\n`);
const log = { info: say('info'), warn: say('warn') };
const plans = new Map<string, RelayedPlan>();
/** Blocks read on a way that is not walked yet. */
const kept: Headers = new Map();
/** Where the reading begins. It is reached from the newest block, parent by parent: no node is believed about it. */
async function begin(): Promise<{ number: bigint; hash: Hex }> {
  const wanted = BigInt(need('RELAY_FROM_BLOCK'));
  for (;;) {
    const start = await firstBlock(chain, { wanted, old: FINAL_SECONDS, read: kept }).catch((err: unknown) => {
      log.warn({ err: reasonOf(err) }, 'the first block could not be read yet');
      return null;
    });
    if (start !== null) return start;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}
const from = await begin();
/** Every block that was read, by its number. Each was named by the one after it. */
const line = new Map([[from.number, from.hash]]);
let last = from.number;
/** Blocks of the line that are kept. */
const KEPT = 20_000n;
/** Blocks whose reports are read together. */
const STRETCH = 1_000;
const reports = new Reports(chain, { logsAgainMs: 5_000 });

/** The way from what we have read up to this block. */
function wayUp(head: Header): Promise<Way | null> {
  return wayTo(chain, {
    top: head,
    cursor: last,
    lowest: last - from.number > KEPT ? last - KEPT : from.number,
    known: async () => line,
    kept,
  });
}

/** Reads what is new on the chain, block by block and by their hashes, so that a node without a block cannot say that it was empty. */
async function read(): Promise<void> {
  for (;;) {
    const head = await chain.latest();
    if (head.number <= last) return;
    const way = await wayUp(head);
    if (!way) return;
    kept.clear();
    for (let i = 0; i < way.blocks.length; i += STRETCH) {
      const blocks = way.blocks.slice(i, i + STRETCH);
      for (const event of (await reports.all(blocks)).events) {
        if (event.kind !== 'created' || (account !== null && event.account !== account)) continue;
        const terms = readTerms(event.params, repeatOrders);
        // One that pays somebody else was made by a false page, or is none of ours.
        if (terms === null || (await chain.accountOf(terms.receiver)) !== event.account) continue;
        const id = planId(event.params);
        if (!plans.has(id + event.account)) log.info({ plan: id, kind: terms.kind }, 'found an order');
        plans.set(id + event.account, { id, account: event.account, params: event.params, terms });
      }
      for (const block of blocks) {
        line.set(block.number, block.hash);
        line.delete(block.number - KEPT);
        last = block.number;
      }
    }
  }
}

const relay = new Relay({
  chain,
  book,
  log,
  plans: async (now) => {
    for (const [key, plan] of plans) if (endOf(plan.terms) < now) plans.delete(key);
    return [...plans.values()];
  },
  document: async () => null,
  retrySeconds: whole('RELAY_RETRY_SECONDS', { otherwise: 15, least: 1, most: 600 }),
  // What we have read reaches down to a block that nobody can replace. A block that leads there follows it.
  follows: async (head) => head.number - last <= 100n && (await wayUp(head)) !== null,
});
log.info({ chainId: CHAIN.id, fromBlock: from.number.toString() }, 'relay running');
for (;;) {
  try {
    await read();
    await relay.tick();
  } catch (err) {
    log.warn({ err: reasonOf(err) }, 'a round failed; the next one tries again');
  }
  await new Promise((resolve) => setTimeout(resolve, pollMs));
}
