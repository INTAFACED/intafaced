import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

/** The calls that send an order on its way to the venue (`features/trade/venue-api.ts`): prepared, signed and submitted. */
const SENDS = /\/api\/v1\/venue\/(prepare|submit|orders|spot-orders|agent\/orders|protections)(\/|\?|$)/;

// The book's last price is the redesign ladder's last-price key (issue 13829): a round pill 24 tall, its figure 13px bold
// with 16px ends, no fade, its fill alone changing under the pointer and while pressed. A press puts the last price on the
// ticket as a limit price, on the side the ticket is already on, and sends nothing.
test('desk at 1710x985: the book last price is a 24px round key that puts the price on the ticket on its side', async ({ page }) => {
  const sent = [];
  page.on('request', (r) => {
    if (r.method() !== 'GET' && SENDS.test(new URL(r.url()).pathname)) sent.push(`${r.method()} ${r.url()}`);
  });
  await openDesk(page, 1710, 985);
  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  const key = column.getByTestId('perps-book-last');
  await expect(key).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await column.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/book-last-1710.png` });
  const figure = (await key.textContent()).trim();
  await expect(key).toHaveAccessibleName(`Use the last price, ${figure}, on the ticket`);

  const look = () =>
    key.evaluate((el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName,
        height: Math.round(r.height),
        round: Number.parseFloat(s.borderTopLeftRadius) >= r.height / 2 - 0.5,
        ends: [s.paddingInlineStart, s.paddingInlineEnd].map((v) => Math.round(Number.parseFloat(v))),
        type: `${Math.round(Number.parseFloat(s.fontSize))}px ${s.fontWeight}`,
        fade: s.transitionDuration.split(',').every((d) => Number.parseFloat(d) === 0),
        fill: `${s.backgroundColor} ${s.backgroundImage}`,
        text: s.color,
      };
    });
  await page.mouse.move(1, 1);
  const rest = await look();
  expect(rest).toMatchObject({ tag: 'BUTTON', height: 24, round: true, ends: [16, 16], type: '13px 700', fade: true });
  await key.hover();
  const over = await look();
  await page.mouse.down();
  const held = await look();
  await page.mouse.move(1, 1);
  await page.mouse.up();
  expect(over.fill, 'its fill changes under the pointer').not.toBe(rest.fill);
  expect(held.fill, 'and again while pressed').not.toBe(over.fill);
  expect([over.text, held.text], 'its figure keeps its colour').toEqual([rest.text, rest.text]);

  // A press puts the last price on the ticket as a limit, on the side the ticket is on: Short chosen first, Short kept.
  const ticket = page.getByTestId('perps-ticket');
  const side = (name) => ticket.getByRole('button', { name, exact: true });
  await side('Short').click();
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'true');
  const last = (await key.textContent()).trim();
  await key.click();
  await expect(side('Short')).toHaveAttribute('aria-pressed', 'true');
  await expect(ticket.getByTestId('venue-order-types')).toHaveAttribute('data-value', 'limit');
  await expect(ticket.getByTestId('perps-ticket-price')).toHaveValue(last.replace(/,/g, ''));
  // On Long, a press keeps Long.
  await side('Long').click();
  await key.click();
  await expect(side('Long')).toHaveAttribute('aria-pressed', 'true');
  await expect(ticket.getByTestId('perps-ticket-price')).toHaveValue(last.replace(/,/g, ''));

  await page.waitForLoadState('networkidle').catch(() => {});
  expect(sent, 'no press sends an order').toEqual([]);
});

test('desk at 390x844: the book last price key shows whole and takes a finger', async ({ page }) => {
  await openDesk(page, 390, 844);
  // A phone's chart starts with its book closed; its key opens it.
  await page.getByTestId('venue-book-tape-toggle').click();
  const key = page.getByTestId('perps-chart').getByTestId('perps-book-last');
  await key.scrollIntoViewIfNeeded();
  await expect(key).toBeVisible();
  const seen = await key.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = (x, y) => {
      const at = document.elementFromPoint(x, y);
      return at === el || el.contains(at);
    };
    return {
      whole: el.scrollWidth <= el.clientWidth + 1,
      inWindow: r.left >= 0 && r.right <= innerWidth,
      finger: Math.round(r.height) >= 44 && Math.round(r.width) >= 44,
      // Its middle, and each round end's centre: a pill takes no press in the corners its rounding cuts away.
      shown: [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + r.height / 2, r.top + r.height / 2],
        [r.right - r.height / 2, r.top + r.height / 2],
      ].every(([x, y]) => hit(x, y)),
    };
  });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/book-last-390.png` });
  expect(seen).toEqual({ whole: true, inWindow: true, finger: true, shown: true });
});
