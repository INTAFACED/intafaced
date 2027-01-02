import { COMPOSABLE_ABI, homeStep, planId, wayHome } from '@intafaced/onchain-desk-contract/signed';
import { endsPlainly } from '@intafaced/feature-kit';
import { getAbiItem, isAddress, type Hex } from 'viem';
import { foundIn } from './chain/agreed.js';
import { Chain, lower } from './chain/chain.js';
import { COW, TOKENS } from './chain/network.js';
import { wire } from './money.js';

/**
 * How a customer ends every repeated and stop order and brings their money home when this desk is gone. It needs a node and nothing
 * else, sends nothing and has no key: it prints the transactions, one JSON line each, for the customer's own wallet to send. What there is to say about them
 * goes to the other output.
 *
 *   RELAY_RPC_URL=... RELAY_WALLET=0x... npm run without-us
 *
 * RELAY_START_BLOCK: a block before the first order, so that it needn't look through the whole network for the orders.
 */
const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`onchain_desk.setting_missing: set ${name}`);
  return value;
};
endsPlainly();
const wallet = lower(need('RELAY_WALLET'));
if (!isAddress(wallet, { strict: false })) throw new Error('onchain_desk.setting_invalid: RELAY_WALLET is not an address');
const start = process.env['RELAY_START_BLOCK']?.trim() || '0';
if (!/^\d+$/.test(start)) throw new Error('onchain_desk.setting_invalid: RELAY_START_BLOCK is not a number');
const chain = new Chain(need('RELAY_RPC_URL'), 1_000);
await chain.checkAtBoot([]);
const account = await chain.accountOf(wallet);
const { number } = await chain.current();
const print = ({ label, to, data }: { label: string; to: string; data: string }) =>
  void process.stdout.write(`${JSON.stringify({ what: label, to, data })}\n`);
const say = (text: string) => void process.stderr.write(`${text}\n`);

say('Looking for the orders of this wallet. With RELAY_START_BLOCK, a block before the first of them, that goes faster.');
/** Every order that this account ever agreed to on its own, whoever made it. */
const { ids, unread } = await foundIn(
  async (fromBlock, toBlock) => {
    const event = getAbiItem({ abi: COMPOSABLE_ABI, name: 'ConditionalOrderCreated' });
    const logs = await chain.client.getLogs({
      address: COW.composable.address,
      event,
      args: { owner: account },
      fromBlock,
      toBlock,
      strict: true,
    });
    return logs.map((log) => planId(log.args.params));
  },
  { from: BigInt(start), to: number },
);
const running: Hex[] = [];
for (const id of ids) if (await chain.planAgreed(account, id)) running.push(id);
if (unread.length > 0)
  say(
    `This node doesn't say which orders there are from block ${unread[0]} on. None of them can trade once the first transaction is in. But don't allow CoW Protocol anything from the order account again after that, or they go on. With another node, or RELAY_START_BLOCK, they can be found and taken out.`,
  );

for (const step of wayHome(wallet, running).end) print(step);
let waits = false;
for (const token of TOKENS) {
  const units = await chain.balance(token.address, account, number);
  if (units === 0n) continue;
  waits = true;
  print(homeStep(token, { to: wallet, units, text: wire(token, units) }));
}
say(
  `Send them in this order. Once they are in, run this again: ${waits ? 'if an order fetched or sold something in the meantime, the last amounts are others then' : 'if an order fetched something in the meantime, it says how to bring that home'}.`,
);
