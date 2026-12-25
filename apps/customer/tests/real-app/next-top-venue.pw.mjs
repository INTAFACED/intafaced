// World: book, restart
import { verify } from './desk.mjs';
import { test, expect } from './journey.mjs';
import { asksOf } from './gathered.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { venueRecord, testVenue } from './venue.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { answer, expectFront, fillTicket, openToTrade, review, send, theTrade, windowsAway } from './next-front.mjs';

const run = nextVenue('top');
const wait = { timeout: 30_000 };
const market = 'ETH-PERP';
const cash = (value) => {
  const cents = ((value < 0n ? -value : value) + toUnits('0.005')) / toUnits('0.01');
  return (value < 0n ? '−' : '') + '$' + (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');
};
async function confirm(action) {
  await send(action);
  const got = await answer(action);
  expect(got.result, got.words).toBe('accepted');
  await windowsAway(action.page);
}
// Catches adding margin twice for one crossing, or taking more than the confirmed cap while the browser is away.
test('J-derivatives-06 #4 two automatic top-ups, once per crossing, and nothing beyond the limit', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const { owner, privateKey } = await wallet(market);
  await verify(page, run.read().listed, 'Basic');
  const connected = await openToTrade(page, run.read().listed, privateKey);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const held = async () => {
    const positions = await read('/positions');
    expect(positions).toHaveLength(1);
    return positions[0];
  };
  await fillTicket(page, { market, side: 'long', size: '0.1', stop: '2600' });
  await page.getByRole('combobox', { name: 'Leverage', exact: true }).selectOption('5');
  const entry = theTrade(page);
  const first = await review(entry);
  expect(first.sends, first.words).toBe(true);
  await confirm(entry);
  const start = await held();
  const initial = toUnits(start.margin);
  const level = toUnits(start.margin) + toUnits(start.unrealisedPnl) - toUnits('10');
  const button = (name) => page.getByRole('button', { name, exact: true });
  await button('Home').click();
  await expectFront(page, 'next');
  await page.keyboard.press('Control+k');
  const field = page.getByRole('combobox', { name: 'Search or say what to do' });
  await field.fill('auto top up eth');
  await page
    .getByRole('option', { name: /Let .* top itself up/ })
    .first()
    .click(wait);
  const box = (name) => page.getByRole('textbox', { name });
  await box(/^Starts when/).fill(fromUnits(level));
  await box(/^Add each time/).fill('5');
  await box(/^At most in all/).fill('10');
  const signatures = () => connected.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;
  const beforePermission = signatures();
  const allow = button(/^Allow stops(?: (?:↵|Enter))?$/);
  await allow.click(wait);
  await expect(allow).toBeHidden(wait);
  await expect.poll(signatures, wait).toBe(beforePermission + 1);
  const recorded = signatures();
  const saved = [];
  page.on('request', (r) => {
    if (r.url().includes('/autoTopUp.set')) saved.push(r);
  });
  await button(/^Review\b/).click(wait);
  const hold = button(/^Hold to let ETH top itself up/i);
  await expect(hold).toBeEnabled(wait);
  await expect(page.getByText(cash(level), { exact: true }).first()).toBeVisible();
  await expect(page.getByText('$10.00, 2 times', { exact: true })).toBeVisible();
  expect(saved.length).toBe(0);
  expect((await held()).margin).toBe(start.margin);
  const response = page.waitForResponse((r) => r.url().includes('/autoTopUp.set') && r.request().method() === 'POST');
  await hold.click({ delay: 1200 });
  const set = await response;
  expect(set.ok()).toBe(true);
  await expect(page.getByRole('heading', { name: 'It tops itself up' })).toBeVisible(wait);
  expect(saved.length).toBe(1);
  const agents = await read('/agents');
  expect(agents.filter((a) => a.name === 'protections')).toHaveLength(1);
  expect(agents.filter((a) => a.name === 'auto-top-up')).toHaveLength(0);
  const isSetting = (url) => url.pathname === '/api/trade/trpc/autoTopUp.get';
  const query = page.waitForRequest((r) => r.method() === 'GET' && asksOf(r.url()).some(isSetting));
  await page.reload();
  const get = await query;
  const url = asksOf(get.url()).find(isSetting);
  expect(url.origin).toBe(new URL(get.url()).origin);
  const authorization = await get.headerValue('authorization');
  expect(Boolean(authorization)).toBe(true);
  const setting = async () => {
    const reply = await page.request.get(url.href, { headers: { authorization } });
    expect(reply.ok()).toBe(true);
    const body = await reply.json();
    return body.result.data;
  };
  const snapshot = async (n) => {
    const s = await setting();
    expect(s.setting.on).toBe(true);
    expect(toUnits(s.setting.triggerLevel)).toBe(level);
    expect(toUnits(s.setting.amountEach)).toBe(toUnits('5'));
    expect(toUnits(s.setting.cap)).toBe(toUnits('10'));
    expect(s.permission.approved).toBe(true);
    expect(toUnits(s.permission.cap)).toBe(toUnits('10'));
    const moved = BigInt(n) * toUnits('5');
    expect(toUnits(s.setting.added)).toBe(moved);
    expect(toUnits(s.permission.used)).toBe(moved);
    expect(s.topUps).toHaveLength(n);
    for (const t of s.topUps) {
      expect(t.state).toBe('added');
      expect(toUnits(t.amount)).toBe(toUnits('5'));
      expect(t.changeKey === 'margin:' + owner + ':eth-perp:auto:' + t.sequence).toBe(true);
    }
    expect(new Set(s.topUps.map((t) => t.changeKey)).size).toBe(n);
    expect(toUnits((await held()).margin)).toBe(initial + moved);
    expect(signatures()).toBe(recorded);
  };
  const mark = async (price) => expect((await testVenue('/test/set-mark', { symbol: market, price })).status).toBe(200);
  try {
    await snapshot(0);
    for (let n = 1; n <= 3; n++) {
      const p = await held();
      const delta = toUnits(p.margin) + toUnits(p.unrealisedPnl) - level + toUnits('1');
      const next = toUnits(p.markPrice) - (delta * toUnits('1')) / toUnits(p.size);
      expect(next).toBeGreaterThan(toUnits('2600'));
      await mark(fromUnits(next));
      if (n <= 2) {
        // The service reads the setting before the history. A pre-crossing armed flag can arrive with a new entry (#18002).
        await expect.poll(async () => (await setting()).topUps.map((t) => t.state), wait).toEqual(Array(n).fill('added'));
        await expect.poll(async () => (await setting()).setting.armed, wait).toBe(true);
      } else await expect.poll(async () => (await setting()).setting.stopped, wait).toMatch(/^(permission_)?cap$/);
      await snapshot(Math.min(n, 2));
    }
  } finally {
    await mark(start.markPrice);
  }
});
