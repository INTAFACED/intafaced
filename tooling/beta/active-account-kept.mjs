/**
 * A filled account's dollars outside the exchange. The beta's TEST chain and its TEST partner forget everything when they start again, each
 * on its own, so the beta's own loop calls `keepFilled`: it writes down what lies in the wallet and in Spending, and puts exactly that back.
 * Money that moved between the two since the last look is found again on the chain and in the bank's list, so no move is lost or made twice.
 * Only a new chain takes both back to the last look, with what its own list brings after that. Whom it keeps stands in the stack's own folder.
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
/**
 * What the chain's own list of named payments brings into this wallet, all together. The list only grows, and a payment stands on it before it is made
 * (`paidList` in tooling/scripts/local-test-chain-once.mjs), so a last line without its end is one that was never made.
 */
function listedTo(state, wallet) {
  const file = path.join(state, 'test-chain-paid.jsonl');
  if (!fs.existsSync(file)) return 0n;
  const text = fs.readFileSync(file, 'utf8');
  return text
    .slice(0, text.lastIndexOf('\n') + 1)
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((one) => one.asset === 'USDC' && one.to === wallet.toLowerCase())
    .reduce((sum, one) => sum + BigInt(one.amount), 0n);
}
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

/** Where Spending takes a person's dollars in: the TEST partner's own rule (`crates/svc-bank/src/partner/pay_in.rs`). */
export const spendingOf = (user) => `0x${createHash('sha256').update(`INTAFACED TEST partner pay-in:${user}`).digest('hex').slice(24)}`;

/** What the past left in a wallet and in Spending, in the token's smallest unit. The next look puts it there. */
export function remember(state, wallet, { user, usd, spending }) {
  const all = readJson(keptFile(state), {});
  all[wallet] = {
    user,
    lies: false,
    bank: null,
    usd: String(usd),
    listed: String(listedTo(state, wallet)),
    gas: String(GAS),
    spending: String(spending),
  };
  write(keptFile(state), all);
}

/** Those whose Spending was looked at as a whole: all of it comes back from here, and a grant on top would grow with every start. */
export const keptWhole = (state) =>
  new Set(Object.values(readJson(keptFile(state), {})).flatMap((kept) => (kept.whole ? [kept.user] : [])));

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
    head: async () => Number(await rpc('eth_blockNumber')),
    holds: async (who, block = null) =>
      BigInt(await rpc('eth_call', [{ to: token, data: `0x70a08231${word(who)}` }, block === null ? 'latest' : `0x${block.toString(16)}`])),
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
function unitsOf(amount) {
  const [, whole, part = ''] = /^(\d+)(?:\.(\d{1,6}))?$/.exec(amount) ?? [];
  if (whole === undefined) throw new Error('the TEST partner names an amount finer than its dollar');
  return BigInt(whole) * 1_000_000n + BigInt(part.padEnd(6, '0'));
}

/** What the bank says this person has in Spending, including what must stay reserved. Null: it can't say it now. `old`: this bank is too old to be asked. */
async function standing({ call, pause }, owner, more = {}) {
  for (let i = 0; i < 4; i++) {
    const said = await call('/standing', { owner, ...more }).catch(() => ({ status: 0 }));
    if (said.status === 200) {
      const [free, beside, waiting, leaving, seen, sent] = ['free', 'beside', 'waiting', 'leaving', 'seen', 'sent'].map((k) =>
        unitsOf(said.json[k]),
      );
      const { head, since, commitments } = said.json;
      if (commitments) {
        const reserved = [...commitments.spaces, ...commitments.cards].reduce((sum, row) => sum + unitsOf(row[1]), 0n);
        if (reserved !== beside || (leaving > 0n && !commitments.outgoing.length)) throw new Error('Incomplete TEST commitments');
      } else if (beside || leaving || waiting) throw new Error('The TEST bank cannot yet save commitments');
      return {
        reservedBills: said.json.reservedBills === true,
        has: free + beside + waiting + leaving,
        head,
        since,
        commitments,
        seen,
        sent,
      };
    }
    if (said.status === 404) return 'old';
    // the first question makes it look at the chain for this person, and that takes a moment
    await pause(1_200);
  }
  return null;
}

/**
 * On a bank that has just started: what lay in Spending at the last look, with what was paid in since and that this bank hasn't seen itself,
 * and without what has left since.
 */
async function giveBack(chain, door, kept, bank) {
  // Re-read unconfirmed deposits from the chain. "seen" below deducts them from the grant.
  const now = await standing(door, kept.user, kept.since ? { since: kept.since } : {});
  if (now === null) return false;
  let owed = BigInt(kept.spending);
  if (now !== 'old') {
    const missed = (await chain.holds(spendingOf(kept.user), Math.min(now.head, await chain.head()))) - now.seen;
    kept.paid ??= String(missed);
    kept.sent ??= String(now.sent);
    owed += missed - BigInt(kept.paid) - (now.sent - BigInt(kept.sent));
    if (owed < 0n) owed = 0n;
  }
  const must = async (route, body, also = null) => {
    const said = await door.call(route, { owner: kept.user, ...body });
    if (said.status !== 200 && said.json?.error !== also)
      throw new Error(`the TEST partner refused ${route}: ${said.status} ${said.json?.error ?? ''}`);
  };
  await must('/set', { custody: 'off' });
  // another amount under this name: it got its money before, and moved some of it before that could be written down
  const reserved = now !== 'old' && now.reservedBills;
  const saved = kept.commitments ?? (reserved ? { spaces: [], cards: [], outgoing: [] } : null);
  if (saved && (reserved || saved.spaces.length || saved.cards.length || saved.outgoing.length)) {
    if (now === 'old' || !now.commitments) throw new Error('The TEST bank cannot restore commitments');
    await must('/standing', { restore: { ...saved, amount: dollars(owed), sent: dollars(now.sent) } });
  } else if (owed > 0n) await must('/fund', { fundId: FUND_ID, assetId: 'USDC', amount: dollars(owed) }, 'bank.partner_move_conflict');
  else if (now !== 'old' && !(await standing(door, kept.user, { open: true }))) return false;
  kept.bank = bank;
  return true;
}

/**
 * On a chain that starts from nothing: what the wallet held at the last look, and what the chain's list brought it after that. The chain pays its list first,
 * so every name on it is used up and nothing of it comes on top. Whatever joins the list meanwhile sends this round once more. It is the same sum each time,
 * so one that broke off in the middle is simply done again.
 */
async function fill(chain, { state, forgotten }, wallet, kept) {
  for (let i = 0; i < 5; i++) {
    const listed = listedTo(state, wallet),
      since = listed - BigInt(kept.listed ?? listed);
    await forgotten();
    await chain.setHolds(wallet, BigInt(kept.usd) + (since > 0n ? since : 0n));
    if (listedTo(state, wallet) === listed) return;
  }
  throw new Error('payments keep coming in while its wallet is filled');
}

/** Writes down what lies in the wallet and in Spending in one and the same moment, and how much of it the chain's list has brought. */
async function lookAt(chain, { state, forgotten }, wallet, kept, door) {
  const payIn = kept.user && spendingOf(kept.user);
  const onChain = async () => [await chain.holds(wallet), payIn ? await chain.holds(payIn) : 0n];
  for (let i = 0; i < 3; i++) {
    // A chain put back to its copy lacks some of its list until it is asked. After this all of it is there, and so in what is read now.
    const listed = listedTo(state, wallet);
    if (listed > 0n) await forgotten();
    const [usd, paid] = await onChain();
    const bank = door && (await standing(door, kept.user));
    if (listedTo(state, wallet) !== listed) continue;
    if (bank && bank !== 'old') {
      const after = await onChain();
      if (after[0] !== usd || after[1] !== paid) continue;
      // the chain may be a block ahead of what the bank has read
      const read = await chain.holds(payIn, Math.min(bank.head, await chain.head()));
      Object.assign(kept, {
        spending: String(bank.has + paid - read),
        sent: String(bank.sent),
        whole: true,
        commitments: bank.commitments,
        since: bank.since,
      });
    } else if (kept.paid !== undefined) kept.spending = String(BigInt(kept.spending) + paid - BigInt(kept.paid));
    kept.usd = String(usd);
    kept.listed = String(listed);
    if (kept.paid !== undefined || (bank && bank !== 'old')) kept.paid = String(paid);
    break;
  }
  kept.gas = String(await chain.gas(wallet));
}

const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * `partner`: the TEST partner's own door. `bank`: which start of the bank runs now. `forgotten` lets the chain pay what stands on its own list and it has no
 * more.
 */
export async function keepFilled({ state, bank, partner, forgotten = async () => {}, log = (l) => console.log(l), pause = later }) {
  const all = readJson(keptFile(state), {}),
    wallets = Object.entries(all);
  if (wallets.length === 0) return;
  const before = JSON.stringify(all);
  try {
    const chain = await testChain(state);
    if (!chain) return;
    // while the bank is away the wallets are still looked after
    const call = bank ? await partner().catch((err) => void log(`filled accounts: ${err.message}`)) : null;
    const list = { state, forgotten };
    let first = null;
    for (const [i, [wallet, kept]] of wallets.entries()) {
      try {
        if (!kept.lies || (await chain.gas(markOf(wallet))) === 0n) {
          await fill(chain, list, wallet, kept);
          await chain.setGas(wallet, BigInt(kept.gas) < LITTLE_GAS ? GAS : BigInt(kept.gas));
          await chain.setGas(markOf(wallet), 1n);
          // Nothing was paid in on this chain yet. What the bank has sent home since the last look stands on the chain's list, which has brought it into the
          // wallet, so `sent` stays and it doesn't come back to Spending as well.
          Object.assign(kept, { lies: true, paid: '0', since: undefined });
          log(`filled account ${i + 1}: its wallet holds on the new TEST chain what it held before`);
        }
        const door = kept.user && call ? { call, pause } : null;
        if (door && kept.bank !== bank && (await giveBack(chain, door, kept, bank))) {
          write(keptFile(state), all);
          log(`filled account ${i + 1}: its Spending holds again what lay there`);
        }
        await lookAt(chain, list, wallet, kept, kept.bank === bank ? door : null);
      } catch (err) {
        // What can't be given back to one person waits for the next pass. Everybody after them still gets theirs.
        first ??= new Error(`filled account ${i + 1}: ${err.message}`, { cause: err });
      }
    }
    if (first) throw first;
  } finally {
    if (JSON.stringify(all) !== before) write(keptFile(state), all);
  }
}
