import { formatUnits, type Address } from 'viem';
import { Chain } from '../src/chain/chain.js';
import { CHAIN, COW, TOKENS, type Token } from '../src/chain/network.js';
import { OrderBook } from '../src/cow/order-book.js';
import { orderAppData } from '../src/cow/order.js';

/**
 * Looks at the real test network and changes nothing: are CoW's contracts and the tokens what this service was written for, and does
 * CoW's order book give a price? A quote is only a question. No order is placed, there is no key, and nothing is sent on the chain.
 */
const NODE = 'https://ethereum-sepolia-rpc.publicnode.com';
const ORDER_BOOK = 'https://api.cow.fi/sepolia';
/** Nobody's wallet. A quote needs an address, not a signature. */
const NOBODY: Address = '0x000000000000000000000000000000000000dEaD';
/** TEST value, sent along to see that the order book takes our order text with a fee in it. */
const TEST_FEE_BPS = 10;
const [USDC, WETH] = TOKENS as [Token, Token];
const SELL = 10n ** 17n;

const say = (text: string) => process.stdout.write(`${text}\n`);

const chain = new Chain(NODE, 1_000);
await chain.checkAtBoot(null);
const { number, time } = await chain.latest();
say(`Network       ${CHAIN.name} (${CHAIN.id}), block ${number}, ${new Date(Number(time) * 1000).toISOString()}`);
say(`Contracts     all ${Object.keys(COW).length} of CoW's hold the code this service was checked with`);
const price = await chain.price(WETH, time);
for (const token of TOKENS) {
  const now = token === WETH ? price : await chain.price(token, time);
  say(`Chainlink     ${token.symbol} ${now === null ? 'has no fresh price' : `${formatUnits(now, 8)} dollars`}`);
}

const quote = await new OrderBook(ORDER_BOOK).quote({
  wallet: NOBODY,
  sellToken: WETH.address,
  buyToken: USDC.address,
  sellUnits: SELL,
  appData: orderAppData({ bps: TEST_FEE_BPS, recipient: NOBODY }).document,
  validFor: 600,
});
if (quote.at === 'yes') {
  const { buyUnits, costUnits } = quote.value;
  say(
    `Quote         ${formatUnits(SELL, 18)} WETH for ${formatUnits(buyUnits, 6)} USDC, network cost ${formatUnits(costUnits, 18)} WETH included`,
  );
  if (price !== null)
    say(
      `Chainlink     would make that ${formatUnits((SELL * price) / 10n ** 20n, 6)} USDC. The test tokens have no real market, so these two can be far apart.`,
    );
} else {
  say(`Quote         none: ${quote.at === 'no' ? `${quote.reason}, ${quote.text}` : 'the order book did not answer'}`);
  process.exitCode = 1;
}
say('No order was placed and nothing was sent on the chain. Our own contract for repeated orders was not looked at.');
