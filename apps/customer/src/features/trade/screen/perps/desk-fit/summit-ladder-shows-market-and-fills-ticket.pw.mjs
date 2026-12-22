import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, publishLiveFigures, routeChartMarkets, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const SENDS = /\/api\/v1\/venue\/(prepare|submit|orders|spot-orders|agent\/orders|protections)(\/|\?|$)/;
const BOOK = demoAnswer('/api/v1/venue/book?symbol=BTC-PERP&depth=20', 'GET', null, { signedIn: true, now: DEMO_NOW }).json;
const BEST_ASK = BOOK.value.asks[0].price;
const shots = process.env.PERPS_FIT_SHOTS;
const shoot = (target, name) => (shots ? target.screenshot({ path: `${shots}/${name}.png` }) : undefined);

const open = (page, width, height, book) =>
  openDesk(page, width, height, async () => {
    await publishLiveFigures(page);
    await routeChartMarkets(page, { more: true });
    if (book)
      await page.route(/\/api\/v1\/venue\/book\?/, (route) =>
        new URL(route.request().url()).searchParams.get('symbol') === 'BTC-PERP'
          ? route.fulfill({ json: { ...BOOK, value: { ...BOOK.value, ...book } } })
          : route.fallback(),
      );
  });
const choose = async (page, trigger, item) => {
  await page.getByTestId(trigger).first().click();
  await page.getByTestId(item).click();
  await page.keyboard.press('Escape');
};
const pressMiddle = async (page, target) => {
  const { x, y, width, height } = await target.boundingBox();
  await page.mouse.click(x + width / 2, y + height / 2);
};
const cutWords = (panel) =>
  panel.locator('aside').evaluate((root) =>
    [...root.querySelectorAll('td, th, button, p, span')]
      .filter(
        (el) => el.getClientRects().length && !el.closest('.lit-sr') && el.children.length === 0 && el.scrollWidth > el.clientWidth + 1,
      )
      .filter((el) => getComputedStyle(el).display !== 'inline')
      .map((el) => el.textContent),
  );
const middleOffset = (panel) =>
  panel.evaluate((root) => {
    const view = root.querySelector('table').parentElement.getBoundingClientRect();
    const head = root.querySelector('thead').getBoundingClientRect().height;
    const mid = root.querySelector('[data-half="middle"]').getBoundingClientRect();
    return Math.abs(mid.top + mid.height / 2 - (view.top + head + (view.height - head) / 2));
  });

for (const [width, height] of [
  [1440, 900],
  [1920, 1080],
  [2560, 1440],
  [5120, 1440],
]) {
  // Catches: the middle of the book off centre or a heading cut at one of the desk's four sizes, a row whose size takes no click, or a click that sends an order; only a real layout and pointer show them.
  test(`Summit at ${width}x${height}: the book keeps its middle in the middle, the ladder keeps every price step, and a price fills the ticket`, async ({
    page,
  }) => {
    const sent = [];
    page.on('request', (r) => {
      if (r.method() !== 'GET' && SENDS.test(new URL(r.url()).pathname)) sent.push(r.url());
    });
    await open(page, width, height);
    const panel = page.getByTestId('perps-depth');
    await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();
    await expect(panel.getByTestId('perps-book-last')).toBeVisible();
    await expect(panel.getByTestId('perps-book-spread')).toContainText('bps');
    expect(await middleOffset(panel)).toBeLessThanOrEqual(24);
    expect(await cutWords(panel)).toEqual([]);
    await shoot(panel, `book-${width}`);

    const ask = panel.locator('[data-testid="perps-book-row"][data-side="ask"][data-best]').getByRole('button');
    await ask.hover();
    await shoot(panel, `book-aim-${width}`);
    await ask.click();
    const ticket = page.getByTestId('perps-ticket');
    await expect(ticket.getByTestId('perps-ticket-price')).toHaveValue(BEST_ASK);
    await expect(panel.getByTestId('perps-book-said')).toContainText('On the BTC-PERP ticket: Long');
    await expect(panel.getByTestId('perps-book-said')).toContainText('Nothing sent.');
    await expect(page.getByTestId('venue-review')).toHaveCount(0);
    await shoot(page, `desk-book-${width}`);
    const deeper = panel.locator('[data-testid="perps-book-row"][data-side="ask"]').first();
    await pressMiddle(page, deeper.getByTestId('perps-book-amount'));
    await expect(ticket.getByTestId('perps-ticket-price')).toHaveValue(await deeper.getByRole('button').getAttribute('data-at'));

    await choose(page, 'perps-book-show', 'perps-book-view-ladder');
    await expect(panel.locator('[data-testid="perps-book-row"][data-side="gap"]').first()).toBeAttached();
    await expect(panel.locator('[data-testid="perps-book-row"][data-best]')).toHaveCount(2);
    expect(await cutWords(panel)).toEqual([]);
    await shoot(panel, `ladder-${width}`);
    const empty = panel.locator('[data-testid="perps-book-row"][data-side="gap"] [data-lane="buy"]').first();
    await pressMiddle(page, empty);
    await expect(ticket.getByTestId('perps-ticket-price')).toHaveValue(await empty.getByRole('button').getAttribute('data-at'));
    const steps = panel.getByTestId('perps-book-price');
    const before = await steps.allTextContents();
    await panel.locator('table').hover();
    await page.mouse.wheel(0, -2_000);
    await expect.poll(() => steps.allTextContents()).not.toEqual(before);
    await panel.getByTestId('perps-book-centre').click();
    await expect.poll(() => steps.allTextContents()).toEqual(before);
    expect(sent, 'no press sends an order').toEqual([]);
  });
}

// Catches: a thin or one-sided book drawn as if it were still loading, at the narrowest desk; its words and rows have to fit there.
test('Summit at 1440x900: a one-sided book and a thin book say what is missing', async ({ page }) => {
  await open(page, 1440, 900, { asks: [], bids: BOOK.value.bids.slice(0, 2) });
  const panel = page.getByTestId('perps-depth');
  await expect(panel).toContainText('No sell orders on the venue');
  await expect(panel.getByTestId('perps-book-spread')).toHaveText('one side only');
  await expect(panel.locator('[data-testid="perps-book-row"][data-side="bid"]')).toHaveCount(2);
  await shoot(panel, 'book-one-sided-1440');
});

// Catches: the last trade leaving the tape with the small ones a floor hides, or its summary line cut; that is a matter of layout.
test('Summit at 2560x1440: the tape keeps the last trade in view, hides small trades and marks large ones', async ({ page }) => {
  await open(page, 2560, 1440);
  const panel = page.getByTestId('perps-tape');
  await expect(panel.getByTestId('perps-tape-row').first()).toBeVisible();
  await expect(panel.getByTestId('perps-tape-last')).toBeVisible();
  const every = await panel.getByTestId('perps-tape-row').count();
  await choose(page, 'perps-tape-show', 'perps-tape-large-1000');
  await shoot(panel, 'tape-2560');
  await choose(page, 'perps-tape-floor', 'perps-tape-from-100');
  await expect.poll(() => panel.getByTestId('perps-tape-row').count()).toBeLessThan(every);
  await expect(panel.getByTestId('perps-tape-last')).toBeVisible();
  expect(await cutWords(panel)).toEqual([]);
  await shoot(panel, 'tape-floor-2560');
});

// Catches: the desk's shared hover painting over a level's depth bar, or the trader's own marks missing from the ladder; styles from two files meet only in a browser.
test('Summit at 2560x1440: grouped wide, the ladder marks the trader’s own orders and entry, and a pointed price keeps its bar', async ({
  page,
}) => {
  await open(page, 2560, 1440);
  const panel = page.getByTestId('perps-depth');
  await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();
  await choose(page, 'perps-book-show', 'perps-book-view-ladder');
  await choose(page, 'perps-book-group', 'perps-book-group-2000');
  await expect(panel.getByTestId('perps-book-mine')).toHaveText([/^0\.050*$/, /^0\.10*$/]);
  await expect(panel.locator('[data-testid="perps-book-row"][data-entry]')).toContainText('57,600');
  await expect(panel.locator('[data-testid="perps-book-row"][data-entry]')).toContainText('Entry');
  expect(await cutWords(panel)).toEqual([]);
  const bid = panel.locator('[data-best="bid"] [data-lane="buy"]');
  const bar = () => bid.evaluate((cell) => getComputedStyle(cell).backgroundImage);
  const still = await bar();
  expect(still).toContain('linear-gradient');
  await bid.hover();
  expect(await bar(), 'the depth bar stays under the pointer').toBe(still);
  await shoot(panel, 'ladder-own-2560');
});
