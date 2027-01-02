#!/usr/bin/env node
/**
 * The daily run's TEST wallets on Hyperliquid's own test network (.github/workflows/hl-venue-daily.yml, on main alone). TEST funds only.
 *   hide   GitHub blacks out the stored key by itself. This has it black out the one that follows from it too.
 *   fill   After a run: the first wallet, which hl-testnet-send.yml refills, brings the others up to what one more day needs.
 *   back   By hand: what the withdrawals paid out, to the first wallet and to "somebody else", goes back to the account that refills it. Short of test ETH for
 *          the fees, the first swaps for some before. An error is an error here.
 *   gather By hand: what lies idle in these wallets goes where the next runs use it. Test ETH beyond the fees becomes test USDC in the first wallet,
 *          and the second gives what it won't need to the third and the first. An error is an error here too.
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { parseUnits, formatUnits } from 'viem';
import { WALLETS } from '../../../../tooling/ci/hl-venue-daily.mjs';
import { hlLiveKey, SOMEBODY } from './hl-file-run.mjs';
import { shares } from './hl-daily-needs.mjs';
import { feesForTheWayBack, fetched, spareEtherSold, testDollarsBackAlone } from './hl-test-purse.mjs';

const keyOf = (wallet) => hlLiveKey({ ...process.env, HL_DAILY_WALLET: String(wallet) });
const cents = (text) => parseUnits(text, 6);
/** TEST: what the first wallet keeps for its own walks, and for each other one: what it holds after a fill, when it gets one, and what its walks need. */
const KEEPS = cents('42');
const WALKS = { full: cents('50'), low: cents('37'), needs: cents('35') };
/** The fourth only sells to the second (next-hl.mjs, `somebodyElse`). */
const OTHERS = [
  ...WALLETS.slice(1).map((wallet) => ({ wallet, ...WALKS })),
  { wallet: 4, full: cents('15'), low: cents('9'), needs: cents('8') },
];

/** Hyperliquid's test network, past our services: what an address can send, and one payment between two of these wallets. */
async function exchange() {
  const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
  const hl = await import(pathToFileURL(path.join(REPO, 'packages', 'venue-hyperliquid', 'dist', 'index.js')).href);
  const url = hl.assertTestnetUrl(hl.HL_TESTNET_API_URL);
  const post = async (to, body) => {
    const reply = await fetch(`${url}${to}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (!reply.ok) throw new Error(`${to}: HTTP ${reply.status}`);
    return await reply.json();
  };
  const free = async (user) => cents((await post('/info', { type: 'clearinghouseState', user })).withdrawable);
  return {
    free,
    /** Sent once. Without an answer nothing goes again: the next run reads what the wallet holds. */
    async pay(from, to, amount) {
      const nonce = BigInt(Date.now());
      const { action, typedData } = hl.usdSendAction(to, formatUnits(amount, 6), nonce);
      const signature = hl.splitSignature(await from.sign({ hash: hl.typedDataDigest(typedData) }));
      const said = await post('/exchange', { action, nonce: Number(nonce), signature });
      if (said.status !== 'ok') throw new Error(`the exchange refused ${to}: ${JSON.stringify(said).slice(0, 200)}`);
    },
  };
}

async function fill() {
  const { free, pay } = await exchange();
  const first = privateKeyToAccount(keyOf(1));
  for (const { wallet, full, low, needs } of OTHERS) {
    const to = privateKeyToAccount(keyOf(wallet)).address.toLowerCase();
    const has = await free(to);
    if (has >= low) {
      console.log(`wallet ${wallet}, ${to}: ${formatUnits(has, 6)} test USDC, enough`);
      continue;
    }
    // It gives what it can spare. The account that refills it belongs to the beta's testers as well, so nothing is drawn from there here.
    const spare = (await free(first.address.toLowerCase())) - KEEPS;
    const more = spare < full - has ? spare : full - has;
    if (has + more < needs)
      console.log(
        `::warning::wallet ${wallet}, ${to}, has ${formatUnits(has, 6)} test USDC and the first can spare ${formatUnits(spare < 0n ? 0n : spare, 6)}: the next run needs ${formatUnits(needs, 6)}`,
      );
    if (more < cents('1')) continue;
    await pay(first, to, more - (more % 10_000n));
    console.log(`wallet ${wallet}, ${to}: had ${formatUnits(has, 6)}, got ${formatUnits(more - (more % 10_000n), 6)} test USDC`);
  }
}

async function gather() {
  const [first, second, third] = WALLETS.map((wallet) => privateKeyToAccount(keyOf(wallet)));
  const { free, pay } = await exchange();
  const at = (one) => one.address.toLowerCase();
  const [has, lacks] = await Promise.all([free(at(second)), free(at(third))]);
  const { toFirst, toThird } = shares({ second: has, third: lacks });
  for (const [to, amount] of [
    [third, toThird],
    [first, toFirst],
  ]) {
    if (amount === 0n) continue;
    const before = await free(at(to));
    await pay(second, at(to), amount);
    const after = await free(at(to));
    console.log(
      `${at(second)} gave ${at(to)} ${formatUnits(amount, 6)} test USDC: ${formatUnits(before, 6)} before, ${formatUnits(after, 6)} now`,
    );
  }
  await spareEtherSold(first);
}

const [what] = process.argv.slice(2);
if (what === 'hide' && process.env.GITHUB_ACTIONS === 'true') {
  for (const wallet of [...OTHERS.map((one) => one.wallet), SOMEBODY])
    for (const text of [keyOf(wallet), keyOf(wallet).slice(2)]) console.log(`::add-mask::${text}`);
} else if (what === 'fill') {
  // It says nothing about the app. A wallet that stays short names itself before the next run's first walk.
  await fill().catch((error) => console.log(`::warning::${error instanceof Error ? error.message : String(error)}`));
} else if (what === 'back') {
  const first = privateKeyToAccount(keyOf(1));
  await feesForTheWayBack(first);
  await fetched(privateKeyToAccount(keyOf(SOMEBODY)), first);
  await testDollarsBackAlone(first);
} else if (what === 'gather') await gather();
else throw new Error('usage: hl-daily-wallets.mjs hide (on GitHub) | fill | back | gather');
