import { isAddress, type Address } from 'viem';
import { Chain, lower } from './chain/chain.js';
import { COW, TOKENS } from './chain/network.js';
import { approve, throughAccount, transferCall } from './cow/plan.js';
import { wire } from './money.js';

/**
 * How a customer ends every repeated and stop order and brings their money home when this desk is gone. It needs a node and nothing
 * else, sends nothing and has no key: it prints the transactions, one JSON line each, for the customer's own wallet to send.
 *
 *   RELAY_RPC_URL=... RELAY_WALLET=0x... npm run without-us
 */
const need = (name: string): string => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`onchain_desk.setting_missing: set ${name}`);
  return value;
};
const wallet = lower(need('RELAY_WALLET'));
if (!isAddress(wallet, { strict: false })) throw new Error('onchain_desk.setting_invalid: RELAY_WALLET is not an address');
const chain = new Chain(need('RELAY_RPC_URL'), 1_000);
await chain.checkAtBoot(null);
const account = await chain.accountOf(wallet);
const { number } = await chain.current();
const print = (what: string, to: Address, data: string) => void process.stdout.write(`${JSON.stringify({ what, to, data })}\n`);

print(
  `End every order that sells ${TOKENS.map((t) => t.symbol).join(' or ')} from the order account, those of other apps too`,
  COW.accounts.address,
  throughAccount(TOKENS.map((t) => approve(t.address, COW.vaultRelayer.address, 0n))),
);
for (const token of TOKENS)
  print(`CoW fetches no more ${token.symbol} from the wallet`, token.address, approve(token.address, COW.poller.address, 0n).callData);
for (const token of TOKENS) {
  const units = await chain.balance(token.address, account, number);
  if (units > 0n)
    print(
      `Bring ${wire(token, units)} ${token.symbol} home. Send it after the first one`,
      COW.accounts.address,
      throughAccount([transferCall(token.address, { to: wallet, units })]),
    );
}
