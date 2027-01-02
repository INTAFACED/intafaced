import { parseAmount } from '@intafaced/ledger-client/money';
import { firstTrade, FirstTradeStopped } from './steps.js';
import { runningVenue } from './venue.js';
import { walletOnPage } from './wallet-page.js';
import { chainAt } from './wallet.js';

/**
 * The first real trade, run by the two founders beside the running venue process:
 *
 *   node packages/venue-hyperliquid/dist/first-trade/run.js --account 0x… --usd 25 --deposit 40 --withdraw 10 --rpc https://…
 *
 * With real money the lock names the trade, so one release lets one trade through. Without a lock `--name` does.
 *
 * It opens nothing: the lock is the venue's, and this asks it like everybody else. It holds no key of the wallet: each signature is asked for on a
 * page, in the owner's own browser. It stops at the first figure that isn't the exchange's, and closes what it opened.
 */
const say = (line: string) => void process.stdout.write(`${line}\n`);
const given = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) given.set(process.argv[i] ?? '', process.argv[i + 1] ?? '');
const named = (name: string): string | null => given.get(`--${name}`)?.trim() || null;
const needed = (name: string): string => {
  const value = named(name);
  if (value === null) throw new FirstTradeStopped(`--${name} is missing`);
  return value;
};
const amountOf = (text: string | null) => (text === null ? null : parseAmount(text));

try {
  const owner = needed('account');
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new FirstTradeStopped('--account is not an address');
  const venue = await runningVenue(process.env.TRADE_USER_VENUE_URL?.trim() || 'http://127.0.0.1:8546');
  const route = await venue.circleDeposit();
  if (route === null) throw new FirstTradeStopped('nobody can say what a deposit costs now, and on which network the money comes back');
  const builder = process.env.TRADE_USER_VENUE_BUILDER_ADDRESS?.trim() ?? '';
  const bps = process.env.TRADE_USER_VENUE_BUILDER_FEE_BPS?.trim() ?? '';
  await firstTrade({
    venue,
    chain: await chainAt(needed('rpc'), route.chainId),
    owner: await walletOnPage({ owner, port: Number(named('port') ?? '4610'), say }),
    say,
    plan: {
      run: named('name'),
      symbol: named('market') ?? 'BTC-PERP',
      usd: parseAmount(needed('usd')),
      deposit: amountOf(named('deposit')),
      withdraw: amountOf(named('withdraw')),
      fee: builder !== '' && bps !== '' ? { address: builder, bps: parseAmount(bps) } : null,
    },
  });
  process.exit(0);
} catch (error) {
  say(`stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
