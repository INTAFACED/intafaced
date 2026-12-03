// World: book
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { api } from './stack.mjs';

// intafaced#12722: the test stacks list TEST paper option contracts, so a tester can review, place and cancel a paper
// order. No hold is taken, and live options stay closed with their reason.

const LIVE_CLOSED =
  'Live options are closed. The rule for which asset settles an option is not published. The source of the expiry price is not set up.';

test('a tester places a paper option order and cancels it', async ({ page }) => {
  test.setTimeout(180_000);
  const who = await signUp(page, 'opt');
  await verify(page, who);
  await signIn(page, who);

  // intafaced#12743: the perp desk's options chain reads the market list and, by symbol, each contract's TEST figures.
  const me = await api(who);
  const input = encodeURIComponent(JSON.stringify({ underlying: 'BTC', limit: 500 }));
  const catalogue = await me.get(`/api/trade/trpc/options.catalogue?input=${input}`);
  expect(catalogue.status).toBe(200);
  const { rows } = catalogue.body.result.data;
  expect(rows).toHaveLength(4);
  const listed = (await me.get('/api/v1/markets?limit=500')).body.filter((m) => m.option && m.base === 'BTC').map((m) => m.symbol);
  expect(listed).toEqual(expect.arrayContaining(rows.map((row) => row.symbol)));
  expect(rows.find((row) => row.symbol === 'TESTBTC65000C/USDC')).toMatchObject({
    test: true,
    bid: '1830',
    ask: '1890',
    chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
  });

  await page.goto('/trade/options');
  await expect(page.getByText(LIVE_CLOSED, { exact: true })).toBeVisible();

  const contract = page.getByRole('row').filter({ hasText: 'TESTBTC55000C/USDC' });
  await expect(contract).toContainText('Paper');
  await expect(contract).toContainText('Open');
  await contract.click();

  const ticket = page.getByRole('region', { name: 'Order ticket', exact: true });
  await ticket.getByLabel('Size in contracts', { exact: true }).fill('1');
  await ticket.getByLabel('Limit price', { exact: true }).fill('1200');
  await ticket.getByRole('button', { name: 'Review order', exact: true }).click();
  await expect(ticket).toContainText('1,200 USDC TEST');
  await ticket.getByRole('button', { name: 'Place order', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Place order', exact: true }).click();

  await page.getByRole('tab', { name: 'Orders', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel the order for TESTBTC55000C/USDC', exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel order', exact: true }).click();
  await expect(page.getByRole('row').filter({ hasText: 'TESTBTC55000C/USDC' })).toContainText('Cancelled');
});
