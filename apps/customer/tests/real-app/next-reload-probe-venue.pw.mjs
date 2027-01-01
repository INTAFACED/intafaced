// World: book, gates, restart, stack
// TEMP for #22212, never merged: the first trade of a new person, many times, until a page loads itself again.
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { signOutBrowser } from './stack.mjs';
import { nextOnHyperliquid } from './next-hl.mjs';
import { reviewedAndSent } from './next-hl-trade.mjs';
import { hyperliquidForThisFile } from './venue.mjs';
import { allowStops, fillTicket, openToTrade, theTrade } from './next-front.mjs';

const SYMBOL = 'ETH-PERP';
const { pace, trader, around, quiet } = nextOnHyperliquid('reload-probe', () => hyperliquidForThisFile(test, 'next-reload-probe-venue'));
const SLOWER = [1, 2, 1, 4];

for (let n = 0; n < 20; n += 1)
  test(`probe ${n}, ${SLOWER[n % 4]} times slower`, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const first = await browser.newPage();
    const person = await signUp(first, 'probe', { landing: '/verification' });
    await signOutBrowser(first.context());
    await first.close();
    await pace.ready();
    const { privateKey } = await trader();
    const { under, halfAt } = await around(SYMBOL);
    const size = halfAt(under(100));
    await quiet();
    await openToTrade(page, person, privateKey);
    await quiet();
    await fillTicket(page, { market: SYMBOL, side: 'long', size, price: under(80), stop: under(60) });
    await allowStops(theTrade(page));
    await quiet();
    await fillTicket(page, { market: SYMBOL, side: 'long', size, trail: '5' });
    await page.evaluate(() => (globalThis.stoodBefore22212 = true));
    const slow = await page.context().newCDPSession(page);
    await slow.send('Emulation.setCPUThrottlingRate', { rate: SLOWER[n % 4] });
    await reviewedAndSent(page, theTrade(page), [size, '5']);
    // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- TEMP probe on a branch that never merges: it watches that the page does not reload, and nothing announces that
    await new Promise((go) => setTimeout(go, 2_500));
    expect(await page.evaluate(() => globalThis.stoodBefore22212 === true), 'the page stayed').toBe(true);
  });
