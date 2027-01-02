import type { Address } from 'viem';
import type { App } from '../app.js';
import type { Block } from '../chain/chain.js';
import { tokenAt, type Token } from '../chain/network.js';
import { orderAppData } from '../cow/order.js';
import { bookUnavailable, Refusal } from '../errors.js';
import { ceilDiv, toUnits, wire } from '../money.js';

const BPS = 10_000n;
const QUOTE_SECONDS = 600;

export interface Pair {
  readonly sell: Token;
  readonly buy: Token;
}

export function pairOf(sellToken: string, buyToken: string): Pair {
  const sell = tokenAt(sellToken);
  const buy = tokenAt(buyToken);
  if (sell === undefined || buy === undefined) throw new Refusal('onchain_desk.token_not_listed', 'This desk does not trade that token.');
  if (sell === buy) throw new Refusal('onchain_desk.same_token', 'Choose two different tokens.');
  return { sell, buy };
}

/** What Chainlink says at this block that an amount is worth in the other token, rounded down. */
export async function marketValue(
  app: App,
  { pair: { sell, buy }, sellUnits, block: { time, hash } }: { pair: Pair; sellUnits: bigint; block: Block },
): Promise<bigint> {
  const [sellPrice, buyPrice] = await Promise.all([app.chain.price(sell, time, hash), app.chain.price(buy, time, hash)]);
  if (sellPrice === null || buyPrice === null)
    throw new Refusal(
      'onchain_desk.no_fresh_price',
      'There is no fresh Chainlink price for these tokens, so a fair price cannot be checked. Try again later.',
    );
  return (sellUnits * sellPrice * 10n ** BigInt(buy.decimals)) / (buyPrice * 10n ** BigInt(sell.decimals));
}

/** How far below the market an amount is, in hundredths of a percent, rounded up. Negative when it is above. */
export const belowMarket = (market: bigint, units: bigint): number =>
  market === 0n ? 0 : Number(units <= market ? ceilDiv((market - units) * BPS, market) : -(((units - market) * BPS) / market));

/** The check that stops somebody from selling a fortune into an empty market. */
export function refuseOffMarket(
  app: App,
  { pair, market, units, what }: { pair: Pair; market: bigint; units: bigint; what: string },
): void {
  // Everything is worth more than nothing. An amount that is worth less than one unit cannot be checked, and is not worth trading.
  if (market === 0n) throw new Refusal('onchain_desk.price_off_market', 'This amount is too small to trade.');
  if (units * BPS >= market * (BPS - BigInt(app.settings.maxOffMarketBps))) return;
  const percent = (belowMarket(market, units) / 100).toFixed(2);
  throw new Refusal(
    'onchain_desk.price_off_market',
    `${what} is ${wire(pair.buy, units)} ${pair.buy.symbol}, ${percent}% below the market value of ${wire(pair.buy, market)}. The most this desk allows is ${app.settings.maxOffMarketBps / 100}%.`,
  );
}

export async function quote(
  app: App,
  input: { wallet: Address; sellToken: string; buyToken: string; sellAmount: string; slippageBps: number },
) {
  const pair = pairOf(input.sellToken, input.buyToken);
  const sellUnits = toUnits(pair.sell, input.sellAmount);
  const market = await marketValue(app, { pair, sellUnits, block: await app.chain.current() });
  const { fee } = app.settings;
  const answer = await app.book.quote({
    wallet: input.wallet,
    sellToken: pair.sell.address,
    buyToken: pair.buy.address,
    sellUnits,
    appData: orderAppData(fee).document,
    validFor: QUOTE_SECONDS,
  });
  if (answer.at === 'unknown') throw bookUnavailable();
  if (answer.at === 'no') throw new Refusal('onchain_desk.no_route', `CoW has no price for this: ${answer.text}`);
  const q = answer.value;
  if (q.sellUnits + q.costUnits !== sellUnits || q.sellUnits === 0n) throw bookUnavailable();

  // The network's cost comes out of what is sold; shown here in what is bought. Our fee is a share of the whole trade.
  const networkCost = (q.costUnits * q.buyUnits) / q.sellUnits;
  const ourFee = ceilDiv((q.buyUnits + networkCost) * BigInt(fee.bps), BPS);
  const expected = q.buyUnits - ourFee;
  const atLeast = (expected * (BPS - BigInt(input.slippageBps))) / BPS;
  if (atLeast <= 0n) throw new Refusal('onchain_desk.price_off_market', 'This amount is too small: the fees would take all of it.');
  refuseOffMarket(app, { pair, market, units: atLeast, what: 'The least you would get' });
  const inBuy = (units: bigint) => wire(pair.buy, units);
  return {
    sellToken: pair.sell.address,
    buyToken: pair.buy.address,
    sellAmount: wire(pair.sell, sellUnits),
    expected: inBuy(expected),
    atLeast: inBuy(atLeast),
    networkCost: inBuy(networkCost),
    ourFee: inBuy(ourFee),
    marketValue: inBuy(market),
    belowMarketBps: belowMarket(market, expected),
    expiresAt: q.expiresAt,
  };
}
