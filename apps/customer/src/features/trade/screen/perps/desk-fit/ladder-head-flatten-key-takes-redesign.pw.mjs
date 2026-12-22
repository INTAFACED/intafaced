import { node, openDesk, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const look = (key) =>
  key.evaluate((el) => {
    const css = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      height: Math.round(r.height),
      words: el.textContent,
      whole: el.scrollWidth <= el.clientWidth + 1,
      radius: css.borderTopLeftRadius,
      filled: css.backgroundColor !== 'rgba(0, 0, 0, 0)',
      fade: css.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0),
    };
  });
const KEY = { tag: 'BUTTON', height: 28, words: 'Flatten', whole: true, radius: '4px', filled: true, fade: false };
const place = (root) =>
  root.evaluate((el) => {
    const box = (id) => el.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
    const [k, short, all] = [box('perps-book-flatten'), box('perps-book-short'), el.getBoundingClientRect()];
    return {
      afterShort: k.left >= short.right,
      sameTop: Math.abs(k.top - short.top) <= 1,
      inside: k.left >= all.left && k.right <= all.right,
    };
  });

test('desk at 1710x985: the chart book and the ladder panel each have one 28px Flatten key, in words, beside Long and Short', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1710, height: 985 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/perps?layout=trade');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  const key = column.getByTestId('perps-book-flatten');
  await expect(key).toBeVisible();
  await expect(column.getByTestId('perps-book-said')).toHaveText('2 orders outside view');
  if (process.env.PERPS_FIT_SHOTS) await column.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/book-flatten-1710.png` });
  await expect(key).toBeEnabled();
  await expect(key).toHaveAccessibleName(/^Hold to review closing everything on \S+$/);
  await page.mouse.move(1, 1);
  expect(await look(key)).toEqual(KEY);
  expect(await place(column)).toEqual({ afterShort: true, sameTop: true, inside: true });

  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  const panel = page.getByTestId('perps-depth');
  await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/ladder-flatten-1710.png` });
  await page.mouse.move(1, 1);
  await expect(panel.getByTestId('perps-book-flatten')).toHaveCount(1);
  expect(await look(panel.getByTestId('perps-book-flatten'))).toEqual(KEY);
  expect(await place(panel)).toEqual({ afterShort: true, sameTop: true, inside: true });
});

test('desk at 390x844: the book head’s Flatten is whole and big enough for a finger', async ({ page }) => {
  await openDesk(page, 390, 844);
  await page.getByTestId('venue-book-tape-toggle').click();
  const key = page.getByTestId('perps-chart').getByTestId('perps-book-head-flatten');
  await key.scrollIntoViewIfNeeded();
  await expect(key).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/book-head-flatten-390.png` });
  const fit = await key.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = (x, y) => {
      const at = document.elementFromPoint(x, y);
      return at === el || el.contains(at);
    };
    return {
      finger: Math.round(r.width) >= 44 && Math.round(r.height) >= 44,
      inWindow: r.left >= 0 && r.right <= innerWidth,
      shown: [
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 2, r.top + 2],
        [r.right - 2, r.bottom - 2],
      ].every(([x, y]) => hit(x, y)),
    };
  });
  expect(fit).toEqual({ finger: true, inWindow: true, shown: true });
});
