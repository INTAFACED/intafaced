/**
 * A filled account's dollars outside the exchange. The beta's TEST chain and its TEST partner start empty with every version, so the beta's
 * own loop calls `keepFilled`: on a new chain the wallet gets back what it held when the last one was looked at, and Spending gets what the
 * lived past sent there. On a chain it knows it only writes down what the wallet holds now. Whom it keeps stands in the stack's own folder.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const FUND_ID = 'active-account:v1';
/** Below this the wallet can't pay for a transfer, or nothing could leave it again. */
const GAS = 5n * 10n ** 16n,
  LITTLE_GAS = 10n ** 16n;
const keptFile = (state) => path.join(state, 'active-account-kept.json');
const chainFile = (state) => path.join(state, 'test-chain.json');
const readJson = (file, or) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : or);
const write = (file, value) => {
  fs.writeFileSync(`${file}.new`, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
};
const word = (hex) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0'),
  hexOf = (n) => `0x${word(n.toString(16))}`;
/**
 * An address that nobody has. Something lies on it only where this file has filled the wallet. The chain's first block doesn't tell a new
 * chain from the last one: a start loads a kept copy, blocks and all.
 */
const markOf = (wallet) => `0x${createHash('sha256').update(`INTAFACED filled account:${wallet}`).digest('hex').slice(24)}`;

/** What the past left in a wallet and in Spending, in the token's smallest unit. The next look puts it there. */
export function remember(state, wallet, { user, usd, spending }) {
  const all = readJson(keptFile(state), {});
  all[wallet] = { user, lies: false, bank: null, usd: String(usd), gas: String(GAS), spending: String(spending) };
  write(keptFile(state), all);
}

async function testChain(state) {
  const { rpcUrl, tokens } = readJson(chainFile(state), {});
  if (!rpcUrl) return null;
  if (!['127.0.0.1', 'localhost'].includes(new URL(rpcUrl).hostname)) throw new Error('refused: only a TEST chain on this machine');
  const token = tokens.USD.address;
  const rpc = async (method, params = []) => {
    const answer = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(15_000),
    });
    const { result, error } = await answer.json();
    if (error) throw new Error(`the TEST chain refused ${method}: ${error.message}`);
    return result;
  };
  if (!/^anvil/i.test(await rpc('web3_clientVersion'))) throw new Error('refused: this is not the TEST chain');
  // Its contracts are put in after it starts: until then it is no chain to pay on.
  if ((await rpc('eth_getCode', [token, 'latest'])) === '0x') return null;
  return {
    gas: async (who) => BigInt(await rpc('eth_getBalance', [who, 'latest'])),
    setGas: (who, amount) => rpc('anvil_setBalance', [who, hexOf(amount)]),
    holds: async (who) => BigInt(await rpc('eth_call', [{ to: token, data: `0x70a08231${word(who)}` }, 'latest'])),
    /** Written into the chain as it is, without a payment: the exchange's own list already tells how these dollars came. */
    async setHolds(who, amount) {
      for (let i = 0; i < 20; i++) {
        const slot = await rpc('web3_sha3', [`0x${word(who)}${word(i.toString(16))}`]),
          was = await rpc('eth_getStorageAt', [token, slot, 'latest']);
        await rpc('anvil_setStorageAt', [token, slot, hexOf(amount)]);
        if ((await this.holds(who)) === amount) return;
        await rpc('anvil_setStorageAt', [token, slot, `0x${word(was)}`]);
      }
      throw new Error('the TEST dollar keeps its balances somewhere else');
    },
  };
}

const dollars = (units) => `${units / 1_000_000n}.${String(units % 1_000_000n).padStart(6, '0')}`;

/** `partner`: the TEST partner's own door, asked for only when there is something to say to it. `bank`: which start of the bank runs now. */
export async function keepFilled({ state, bank, partner, log = (l) => console.log(l) }) {
  const all = readJson(keptFile(state), {}),
    wallets = Object.entries(all);
  if (wallets.length === 0) return;
  const before = JSON.stringify(all);
  try {
    const chain = await testChain(state);
    for (const [i, [wallet, kept]] of wallets.entries()) {
      if (!chain) break;
      if (!kept.lies || (await chain.gas(markOf(wallet))) === 0n) {
        await chain.setHolds(wallet, BigInt(kept.usd));
        await chain.setGas(wallet, BigInt(kept.gas) < LITTLE_GAS ? GAS : BigInt(kept.gas));
        await chain.setGas(markOf(wallet), 1n);
        kept.lies = true;
        log(`filled account ${i + 1}: its wallet holds on the new TEST chain what it held before`);
      } else {
        kept.usd = String(await chain.holds(wallet));
        kept.gas = String(await chain.gas(wallet));
      }
    }
    let call = null;
    for (const [i, [, kept]] of wallets.entries()) {
      if (bank && kept.bank !== bank && kept.user && BigInt(kept.spending) > 0n) {
        call ??= await partner();
        for (const [route, body] of [
          ['/set', { custody: 'off' }],
          ['/fund', { fundId: FUND_ID, assetId: 'USDC', amount: dollars(BigInt(kept.spending)) }],
        ]) {
          const said = await call(route, { owner: kept.user, ...body });
          if (said.status !== 200) throw new Error(`the TEST partner refused ${route}: ${said.status} ${said.json?.error ?? ''}`);
        }
        kept.bank = bank;
        log(`filled account ${i + 1}: its Spending holds again what the past sent there`);
      }
    }
  } finally {
    if (JSON.stringify(all) !== before) write(keptFile(state), all);
  }
}
