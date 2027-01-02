import { randomBytes } from 'node:crypto';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { asksOf } from './gathered.mjs';
import { signIn, signUp } from './desk.mjs';
import { api, fromUnits, journeyState, restartService, signOutBrowser, toUnits } from './stack.mjs';
import { exchangeOf } from './next-exchange.mjs';
import { expectFront, STEP_WEIGHT } from './next-front.mjs';
import * as NEEDS from './hl-daily-needs.mjs';
import { onPriceRule, upToLot } from './signing-walk.mjs';
import { wallet } from './next-venue.mjs';
import { hlLiveKey } from './hl-file-run.mjs';
import {
  otherTraderSecret,
  testDeposit,
  testVenue,
  testVenueMinuteHasRoom,
  venueInfo,
  venuePace,
  venueRecord,
  venueRoom,
  LIVE_STEP,
} from './venue.mjs';
import { saidOnVenue, signedOnVenue, venueNow } from './venue-door.mjs';

// What every walk of the new front on Hyperliquid's own test network starts from, and what it leaves: one person whose account has the new
// front, and the funded TEST wallet with nothing open, nothing resting and no permission left of an earlier file.
/** TEST: what a trade is worth in USDC. Its half is still above the exchange's smallest order (10). */
const HALF_WORTH = '13';
const SCALE = toUnits('1');
/**
 * TEST: what the wallet keeps beside its trades, and what trading needs for one day. Every withdrawal takes dollars out of trading, and what stays of it
 * on the way lies with the coins. Four days ran red because trading was short while the same wallet held enough there.
 */
const [COINS_KEEP, TRADING_NEEDS, WORTH_A_MOVE] = [NEEDS.COINS_KEEP, NEEDS.TRADING_NEEDS, NEEDS.WORTH_A_MOVE].map(toUnits);
const AS_HYPERLIQUID = {
  tradesSignedBy: 'session_key',
  exitsWithEntry: true,
  cancelsPerAction: 20,
  mergesSameId: false,
  targetsByPart: true,
  trailsStopsUnnamed: true,
};

/** `open` calls hyperliquidForThisFile with the file's own name, which the daily run reads in the file itself. `buysCoins`: its walk pays for a coin. */
export function nextOnHyperliquid(name, open, { buysCoins = false } = {}) {
  const run = journeyState(`next-${name}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

  test.describe.configure({ mode: 'default' });
  /** Before the exchange's own switch, so it runs while that is still on: the funded wallet holds nothing into the next file. */
  test.afterAll(async () => {
    test.setTimeout(180_000);
    if (venue.key) {
      const key = privateKeyToAccount(venue.key);
      await clear(key);
      await endPermissions(key);
    }
  });
  const venue = open();
  const exchange = exchangeOf(venue.kind);
  const pace = venuePace(test, venue);

  /** TEST setup: one person. */
  test.beforeAll(async ({ browser }) => {
    test.setTimeout(420_000);
    if (!(process.env.JOURNEY_RUN_ID && run.read().person)) {
      const page = await browser.newPage();
      try {
        const person = await signUp(page, 'nexthl', { landing: '/verification' });
        run.reset({ person: { ...person, userId: (await api(person)).userId } });
        await signOutBrowser(page.context());
      } finally {
        await page.close();
      }
    }
    if (!exchange.live) {
      expect((await testVenue('/test/switches', AS_HYPERLIQUID)).body).toMatchObject(AS_HYPERLIQUID);
      // The desk opens on BTC and asks for permission there, so that market looks at the mark price as well.
      for (const symbol of ['BTC-PERP', 'ETH-PERP']) {
        expect((await testVenue('/test/market-triggers', { symbol, sources: ['mark'] })).status).toBe(200);
        expect((await testVenue('/test/market-minimum', { symbol, minOrderNotional: '10' })).status).toBe(200);
      }
    }
    // The wallet's connection to the account lasts the whole walk, as it does for a person on the beta.
    // On the simulator, trade restarts alongside protocol in one stack call so it reloads the switches above.
    await restartService(exchange.live ? 'protocol' : ['trade', 'protocol'], {
      ...venue.settings,
      LOCAL_STACK_VENUE_CONNECTION_TTL_SECONDS: '3600',
    });
    if (!exchange.live) return;
    await endPermissions(privateKeyToAccount(venue.key));
    await purse(privateKeyToAccount(venue.key));
    const page = await browser.newPage();
    try {
      await deskOnceRead(page);
    } finally {
      await page.close();
    }
  });

  /** Live: what lies idle with the coins goes back to trading, what a walk needs there to buy one comes from it, and a wallet that can't pay for the day says so before any walk needs it. */
  async function purse(key) {
    const owner = key.address.toLowerCase();
    const { dollars } = await exchange.coins(owner, 'PURR');
    const move = async (direction, amount) =>
      signedOnVenue(await venueNow(), key, {
        kind: 'spot_perps_transfer',
        direction,
        asset: 'USDC',
        amount: fromUnits(amount),
        moveKey: `test-purse:${Date.now()}`,
      });
    const spare = toUnits(dollars) - COINS_KEEP;
    const lacks = buysCoins ? NEEDS.missingForCoins({ balances: [{ coin: 'USDC', total: dollars, hold: '0' }] }) : 0n;
    if (spare >= WORTH_A_MOVE) await move('spot_to_perps', spare - (spare % (SCALE / 100n)));
    else if (lacks > 0n) await move('perps_to_spot', lacks);
    const trading = async () => toUnits((await exchange.account(owner)).equity);
    await expect
      .poll(async () => (await trading()) >= TRADING_NEEDS, {
        timeout: 30_000,
        message: `the TEST wallet ${owner} holds ${fromUnits(TRADING_NEEDS)} test USDC for trading. Else send it some: hl-testnet-send.yml`,
      })
      .toBe(true);
    console.log(`TEST wallet ${owner}: ${fromUnits(await trading())} test USDC for trading. One day costs about 10.`);
  }

  /** Nothing of an earlier run is left: a run that was cut off can leave an order or a position on the funded wallet. */
  async function clear(key) {
    const owner = key.address.toLowerCase();
    const at = await venueNow();
    const left = (await exchange.orders(owner)).filter((one) => !one.waits);
    for (const { symbol, cloid } of left) {
      expect(cloid, `an order on ${symbol} has a name or a number there`).toBeTruthy();
      await signedOnVenue(at, key, { kind: 'cancel_orders', orders: [{ symbol, venueClientOrderId: cloid }] });
    }
    for (const { symbol, side, size } of await exchange.positions(owner)) {
      const { tickSize } = await listed(symbol);
      const { bid, ask } = await best(symbol);
      const long = side === 'long';
      await signedOnVenue(at, key, {
        kind: 'place_order',
        symbol,
        side: long ? 'sell' : 'buy',
        type: 'market',
        timeInForce: 'IOC',
        amount: size,
        price: onPriceRule((toUnits(long ? bid : ask) * (long ? 95n : 105n)) / 100n, tickSize, !long),
        reduceOnly: true,
        clientOrderKey: `test-clear:${owner}:${symbol}:${Date.now()}`,
        builderFee: null,
      });
    }
    await exchange.holds(owner, {}, 'nothing of an earlier run is left on this wallet');
  }

  /**
   * Every file of the daily run lets a new key act for this wallet, and the exchange takes three at a time: the stops would find no place.
   * Before and after the whole file, never between two walks: the person of this file gives each permission once and keeps it.
   */
  async function endPermissions(key) {
    const at = await venueNow();
    for (const agentAddress of await exchange.permissions(key.address.toLowerCase())) {
      // It takes some seconds to end one, and refuses every other until then. Nothing it answers says when that is over, so the next one is
      // asked for again: a refused one changed nothing, and nothing is signed for an answer that is unknown.
      let said = null;
      await expect
        .poll(
          async () => {
            said = await saidOnVenue(at, key, { kind: 'revoke_agent', agentAddress });
            return said.definite && !said.accepted && said.refusal.code === 'agent_removal_pending';
          },
          { timeout: 90_000, intervals: [3_000, 5_000, 10_000], message: 'the exchange has ended the permission before this one' },
        )
        .toBe(false);
      expect(said, JSON.stringify(said).slice(0, 300)).toMatchObject({ definite: true, accepted: true });
      // The next one to let a key act is the person of a file, and the exchange would refuse them too.
      const ended = Date.now();
      await expect
        .poll(() => Date.now() - ended, { timeout: 20_000, message: 'the exchange has ended that permission' })
        .toBeGreaterThan(9_000);
    }
  }

  /**
   * Live, the desk opened once and left until it asks nothing new: a server that just started
   * reads the history of every market in the list, which is most of what one address may ask in a minute. People meet one that runs.
   */
  async function deskOnceRead(page) {
    let newest = Date.now();
    const asked = new Set();
    page.on('request', (request) => {
      for (const { pathname, search } of asksOf(request.url())) {
        if (!pathname.startsWith('/api/v1/venue/')) continue;
        const read = `${pathname}${search.replace(/\d{10,}|\d{4}-\d\d-\d\dT[^&]*/g, '')}`;
        if (asked.has(read)) continue;
        asked.add(read);
        newest = Date.now();
      }
    });
    await signIn(page, run.read().person, '/verification');
    await page.goto('/trade/futures');
    await expectFront(page, 'next');
    await expect
      .poll(() => Date.now() - newest, { timeout: 120_000, message: 'the desk has asked the exchange all it asks' })
      .toBeGreaterThan(12_000);
  }

  /** Who trades: live the funded TEST wallet, whose key is never written down, else a new one with TEST money. */
  async function trader() {
    if (!venue.key) return wallet('ETH-PERP');
    const key = privateKeyToAccount(venue.key);
    await clear(key);
    return { privateKey: venue.key, owner: key.address.toLowerCase() };
  }
  // The one address the venue's budget counts for nobody. Any other is a second person there, and halves the trader's share.
  const anyone = `0x${'0'.repeat(40)}`;
  const listed = async (symbol) => (await venueRecord(anyone, '/markets')).value.find((one) => one.symbol === symbol);
  const best = async (symbol) => (await venueRecord(anyone, '/best-prices', { symbol })).value;

  /** Prices around the book of now, on the exchange's own steps, and a size whose half can be traded too. */
  async function around(symbol) {
    const { tickSize, lotSize } = await listed(symbol);
    const { bid, ask } = await best(symbol);
    expect(bid !== null && ask !== null, `the exchange has a two-sided book on ${symbol}`).toBe(true);
    const at = (from, percent) => onPriceRule((toUnits(from) * BigInt(percent)) / 100n, tickSize, percent > 100);
    return {
      under: (percent) => at(bid, percent),
      over: (percent) => at(ask, percent),
      halfAt: (price) => upToLot((toUnits(HALF_WORTH) * SCALE) / toUnits(price), lotSize),
      middle: onPriceRule((toUnits(bid) + toUnits(ask)) / 2n, tickSize, false),
      twice: (size) => fromUnits(toUnits(size) * 2n),
    };
  }

  /**
   * A desk and what it reads after an order spend much of what one address may ask the exchange in a minute. Live, that minute is
   * waited out. The TEST exchange says how much of its own is left: a quick machine spent it all before the last step (HTTP 429, #18207).
   */
  const quiet = () => (exchange.live ? venueRoom(LIVE_STEP) : testVenueMinuteHasRoom(STEP_WEIGHT));

  /** TEST setup: the leverage and the margin of the next trade in a market. The exchange takes it only while nothing is open there. */
  const margined = async (privateKey, symbol, leverageBps, marginMode) =>
    signedOnVenue(await venueNow(), privateKeyToAccount(privateKey), { kind: 'update_leverage', symbol, leverageBps, marginMode });

  /** Somebody else, who takes the other side of an order that waits. Live it is the daily run's own fourth wallet, and it leaves with nothing open. */
  async function somebodyElse(symbol) {
    const name = `next-hl-${randomBytes(6).toString('hex')}`;
    const key = privateKeyToAccount(exchange.live ? hlLiveKey({ ...process.env, HL_DAILY_WALLET: '4' }) : otherTraderSecret(name));
    const owner = key.address.toLowerCase();
    if (exchange.live) await clear(key);
    else
      expect(await testDeposit(owner, 'USDC', '3000', `${(await venueInfo()).chainId}:0x${randomBytes(32).toString('hex')}:0`)).toBe(true);
    const at = await venueNow();
    await signedOnVenue(at, key, { kind: 'update_leverage', symbol, leverageBps: 50_000, marginMode: 'isolated' });
    return {
      sells: (amount, price) =>
        saidOnVenue(at, key, {
          kind: 'place_order',
          symbol,
          side: 'sell',
          type: 'limit',
          timeInForce: 'IOC',
          amount,
          price,
          reduceOnly: false,
          clientOrderKey: `test-else:${owner}:${Date.now()}`,
          builderFee: null,
        }),
      leaves: () => (exchange.live ? clear(key) : undefined),
    };
  }

  return { run, venue, exchange, pace, trader, around, quiet, margined, somebodyElse };
}
