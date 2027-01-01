// World: book, gates, restart, stack
import { test, expect } from './journey.mjs';
import { verify } from './desk.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { honestAccount, madeAndCost, reviewedAndSent } from './next-hl-trade.mjs';
import { hyperliquidForThisFile } from './venue.mjs';
import { allowStops, anotherTrail, closeAll, fillTicket, openToTrade, spreadShown, standingStop, theTrade } from './next-front.mjs';

// The exits that the exchange itself keeps, so that somebody can sleep while our service is down: a stop that follows the price, several
// targets with a stop behind each part, and a large order in pieces that each bring their own. After each step the exchange is asked what it holds. Every figure is TEST.
const SYMBOL = 'ETH-PERP';
const { run, exchange, pace, trader, around, quiet } = nextOnHyperliquid('hl-exits', () =>
  hyperliquidForThisFile(test, 'next-hl-exits-venue'),
);

test.beforeEach(({ page }) => {
  const at = () => new Date().toISOString();
  page.on('pageerror', (e) => console.log(at(), 'PAGE ERROR', e.stack ?? e.message));
  page.on('console', (m) => m.type() === 'error' && console.log(at(), 'CONSOLE', m.text()));
  page.on('framenavigated', (f) => f === page.mainFrame() && console.log(at(), 'NAVIGATED', f.url()));
  page.on('requestfailed', (r) => console.log(at(), 'FAILED', r.url(), r.failure()?.errorText));
});
for (let n = 0; n < 12; n += 1)
  test(
    'on Hyperliquid’s test network a stop follows the price from the entry on, takes another distance and gives way to a fixed one ' + n,
    async ({ page }) => {
      test.setTimeout(900_000);
      await pace.ready();
      const { privateKey, owner } = await trader();
      const { under, halfAt } = await around(SYMBOL);
      const [size, stop] = [halfAt(under(100)), under(85)];
      const stands = (exits) => ({ positions: [`long ${size} ${SYMBOL}`], exits: [exits] });
      const before = await exchange.account(owner);
      const began = Date.now() - 1_000;
      await quiet();
      await openToTrade(page, run.read().person, privateKey);
      await quiet();
      await fillTicket(page, { market: SYMBOL, side: 'long', size, price: under(80), stop: under(60) });
      await allowStops(theTrade(page));

      await quiet();
      await fillTicket(page, { market: SYMBOL, side: 'long', size, trail: '5' });
      await reviewedAndSent(page, theTrade(page), [size, '5']);
      await exchange.holds(owner, stands('stop_loss follows 5%'), 'the trade with one stop, which the exchange moves');

      await quiet();
      await reviewedAndSent(page, await anotherTrail(page, SYMBOL, '8'), ['8'], { wider: true });
      await exchange.holds(owner, stands('stop_loss follows 8%'), 'one stop, at its new distance');

      await quiet();
      await reviewedAndSent(page, await standingStop(page, SYMBOL, stop), [stop], { wider: true });
      await exchange.holds(owner, stands(`stop_loss ${stop}`), 'one stop, which stands at its price');

      await quiet();
      await reviewedAndSent(page, closeAll(page, SYMBOL), [size]);
      await exchange.holds(owner, {}, 'nothing is open and nothing rests');
      await madeAndCost(page, owner, { before, began, exchange });
    },
  );
