#!/usr/bin/env node
/**
 * The first real trade, rehearsed on Hyperliquid's own test network with the same code the founders run later
 * (packages/venue-hyperliquid/src/first-trade). Only three things differ: the venue is started here and holds no real money, a test key signs
 * in place of a wallet on a page, and the deposit goes to the account that refills this one, because the test network loses what is sent to an
 * account the real one doesn't know. Run by .github/workflows/hl-venue-daily.yml, on main alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createWalletClient, http, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { arbitrumSepolia } from 'viem/chains';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';
import { enoughTestEth, REFILLS } from './hl-test-purse.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const built = (file) => import(pathToFileURL(path.join(REPO, 'packages', 'venue-hyperliquid', 'dist', file)).href);
const { values } = JSON.parse(fs.readFileSync(path.join(REPO, 'tooling', 'profiles', 'test-owner-values', 'trade.json'), 'utf8'));
const say = (line) => console.log(line);

/** TEST amounts. The exchange takes no order under 10, so half of the order has to be above it. */
const AMOUNTS = { usd: '30', withdraw: '5', deposit: '3' };

const secret = process.env.HL_REHEARSAL_KEY?.trim() ?? '';
if (secret === '') throw new Error('HL_REHEARSAL_KEY is not set: the TEST key of the daily run');
const key = privateKeyToAccount(secret.startsWith('0x') ? secret : `0x${secret}`);

const [{ startHyperliquidVenueServer, typedDataDigest }, { firstTrade }, { stopAfterHalf }, { runningVenue }, { chainAt }] =
  await Promise.all(
    ['index.js', 'first-trade/steps.js', 'first-trade/stop-after-half.js', 'first-trade/venue.js', 'first-trade/wallet.js'].map(built),
  );
const { server, url } = await startHyperliquidVenueServer({ host: '127.0.0.1', port: 0, appEnv: 'test', circleDeposits: true });
const chain = await chainAt(HL_TESTNET_WALLET_NODE.url, HL_TESTNET_WALLET_NODE.chainId);
const wallet = createWalletClient({ account: key, chain: arbitrumSepolia, transport: http(HL_TESTNET_WALLET_NODE.url) });
const amount = (text) => parseUnits(text, 18);

try {
  const deposits = process.env.HL_REHEARSAL_DEPOSIT === 'on';
  if (deposits) await enoughTestEth(key, { say });
  const venue = await runningVenue(url);
  const run = `rehearsal-${process.env.GITHUB_RUN_ID ?? Date.now()}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`;
  const signAction = ({ typedData }) => key.sign({ hash: typedDataDigest(typedData) });
  await firstTrade({
    venue,
    chain,
    say,
    owner: {
      address: key.address,
      signAction,
      signPermission: (permission) => key.signTypedData(permission),
      send: ({ to, data }) => wallet.sendTransaction({ to, data }),
    },
    plan: {
      run,
      symbol: 'SOL-PERP',
      usd: amount(AMOUNTS.usd),
      withdraw: amount(AMOUNTS.withdraw),
      deposit: deposits ? amount(AMOUNTS.deposit) : null,
      rehearsalDepositTo: REFILLS,
      // The walks before it leave their keys behind, as many as the exchange takes. They need this one no more.
      keyName: 'trade-session2',
      fee: {
        address: values.TRADE_USER_VENUE_BUILDER_ADDRESS.value,
        bps: amount(values.TRADE_USER_VENUE_BUILDER_FEE_BPS.value),
      },
    },
  });
  say('');
  say('a stop that is larger than what is left');
  // ETH moves more on the test network than SOL, so its price comes to the stop sooner.
  await stopAfterHalf({ venue, owner: { address: key.address, signAction }, run, symbol: 'ETH-PERP', halfUsd: amount('12'), say });
} catch (error) {
  say(`stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  server.closeAllConnections();
  server.close();
}
