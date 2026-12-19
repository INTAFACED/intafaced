import { connectDeskWallet, deskRoles, keepOwnDesk, node, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const look = (key) =>
  key.evaluate((el) => {
    const css = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const icon = el.querySelector('svg').getBoundingClientRect();
    return {
      tag: el.tagName,
      size: [Math.round(r.width), Math.round(r.height)],
      icon: [Math.round(icon.width), Math.round(icon.height)],
      padding: [css.paddingBlockStart, css.paddingInlineEnd, css.paddingBlockEnd, css.paddingInlineStart].map((v) =>
        Math.round(Number.parseFloat(v)),
      ),
      radius: css.borderTopLeftRadius,
      filled: css.backgroundColor !== 'rgba(0, 0, 0, 0)',
      fade: css.transitionDuration.split(',').some((d) => Number.parseFloat(d) > 0),
    };
  });
const square = ({ control, corner }) => ({ tag: 'BUTTON', size: [control, control], radius: `${corner}px`, filled: true, fade: false });

test('desk at 1710x985: the book and the ladder panel each have a Flatten square in their head', async ({ page }) => {
  await page.setViewportSize({ width: 1710, height: 985 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await keepOwnDesk(page);
  await page.goto('/trade/perps');
  await connectDeskWallet(page);
  const roles = await deskRoles(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const column = page.getByTestId('perps-chart').getByTestId('venue-book-tape');
  const key = column.getByTestId('perps-book-head-flatten');
  await expect(key).toBeVisible();
  await expect(column.getByTestId('perps-book-orders')).toContainText('2 open orders');
  if (process.env.PERPS_FIT_SHOTS) await column.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/book-head-flatten-1710.png` });
  await expect(key).toBeEnabled();
  await expect(key).toHaveAccessibleName(/^Hold to review closing everything on \S+$/);
  await page.mouse.move(1, 1);
  const rest = await look(key);
  expect(rest).toMatchObject(square(roles));
  await key.hover();
  const over = await key.evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).backgroundImage}`);
  await page.mouse.move(1, 1);
  const before = await key.evaluate((el) => `${getComputedStyle(el).backgroundColor} ${getComputedStyle(el).backgroundImage}`);
  expect(over, 'its fill stays under the pointer').toBe(before);

  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  const panel = page.getByTestId('perps-depth');
  await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();
  if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/ladder-head-flatten-1710.png` });
  const ladderKey = panel.getByTestId('perps-book-head-flatten');
  await page.mouse.move(1, 1);
  expect(await look(ladderKey)).toMatchObject(square(roles));
  const place = await panel.evaluate((root) => {
    const box = (id) => root.querySelector(`[data-testid="${id}"]`).getBoundingClientRect();
    const k = box('perps-book-head-flatten');
    const o = box('perps-book-orders');
    const p = root.getBoundingClientRect();
    return { beforeOrders: k.right <= o.left, sameTop: Math.abs(k.top - o.top) <= 1, inside: k.left >= p.left && k.right <= p.right };
  });
  expect(place).toEqual({ beforeOrders: true, sameTop: true, inside: true });
  await expect(panel.getByTestId('perps-book-flatten')).toHaveText('Flatten');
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
