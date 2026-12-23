// World: book, gates, restart, stack
import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { api, journeyState, restartService } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { connectWhenAsked } from './dex.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { exchangeReads } from './exchange-reads.mjs';
import { DESK, SYMBOL, cancelWhatIsLeft, onSimulator, tradingWalk, withdrawalWalk } from './signing-walk.mjs';
import {
  connectVenueWallet,
  hyperliquidForThisFile,
  openVenueDesk,
  startVenueSession,
  testDeposit,
  venueInfo,
  venuePace,
  walletDoorAct,
} from './venue.mjs';

// A wallet in the browser on Hyperliquid's own test network, once a day (intafaced#16632): it approves a trading session, the
// session trades, and the wallet withdraws. Where people trade with play money nobody signs for the real exchange, so this run
// is what shows that signing for it still works.
//
// The daily run on main (.github/workflows/hl-venue-daily.yml) runs it live, with the funded TEST wallet. It is never run from a
// recording: its proof is what the exchange says today, so none is kept. In a pull request it runs on the TEST venue simulator,
// which then signs trades with a session key and takes exits with their entry, as Hyperliquid does. Every figure is TEST.
const J = 'J-wallet-01';
const run = journeyState(`${J}-hl-venue-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const WITHDRAWN = '1.5';

test.describe.configure({ mode: 'default' });
const venue = hyperliquidForThisFile(test, 'J-wallet-01-hl-venue');
const exchange = exchangeReads(venue.kind);
const pace = venuePace(test, venue);
const simulator = onSimulator(test, venue);

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  // The wallet's connection to the account lasts the whole walk, as it does for a person on the beta.
  await restartService('protocol', { LOCAL_STACK_USER_VENUE: venue.kind, LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: '3600' });
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  const page = await browser.newPage();
  try {
    const account = await signUp(page, 'hw01', { landing: '/verification' });
    await verify(page, account);
    run.reset({ account, walletKey: venue.key ? null : testWalletKey() });
  } finally {
    await page.close();
  }
});
test.afterAll(() => restartService('protocol'));

/** TEST money for the simulator's own wallet, in each test: the daily run's wallet holds its own. */
const fundOnSimulator = async (owner) => {
  if (simulator) expect(await testDeposit(owner, 'USDC', '200', `84532:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
};

/** The person and their wallet: the funded TEST wallet live, whose key is never written to the run's state. */
function person() {
  const { account, walletKey } = run.read();
  const key = venue.key ?? walletKey;
  if (!account || !key) throw new Error(`${J} setup made no account and wallet, so this step has no one to act as`);
  return { account, key, owner: privateKeyToAccount(key).address.toLowerCase() };
}

test(`${J} a wallet in the browser on Hyperliquid's test network: it approves a trading session, and the exchange itself shows the order placed, changed and cancelled, the entry with its stop and target, and the close`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const { account, key, owner } = person();
  await connectVenueWallet(account, key);
  await fundOnSimulator(owner);
  if (simulator) {
    await walletDoorAct(await api(account), privateKeyToAccount(key), {
      intent: { kind: 'update_leverage', symbol: SYMBOL, leverageBps: 50_000, marginMode: 'isolated' },
      actionKey: `leverage:${owner}:${SYMBOL.toLowerCase()}:5x`,
    });
  }
  const keysBefore = await exchange.tradingKeys(owner);
  await openVenueDesk(page, account, DESK, key);
  await startVenueSession(page);
  // The funded wallet is the same every day, so an order that a cut-off run left on it goes first.
  await cancelWhatIsLeft(page, { exchange, owner });
  await tradingWalk(page, { exchange, owner, keysBefore });
  await stepPicture();
});

test(`${J} a wallet in the browser on Hyperliquid's test network withdraws: the exchange lists what left, and Arbitrum Sepolia shows it in the wallet`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(600_000);
  const { account, key, owner } = person();
  await fundOnSimulator(owner);
  await pace.ready();
  await connectVenueWallet(account, key);
  await installTestWallet(page, { chainId: (await venueInfo()).chainId, privateKey: key });
  await signIn(page, account, '/verification');
  await withdrawalWalk(page, {
    kind: venue.kind,
    exchange,
    owner,
    amount: WITHDRAWN,
    connect: () => connectWhenAsked(page, page.getByTestId('assets-total')),
  });
  await stepPicture();
});
