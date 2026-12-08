import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The ladder panel as the redesign's ladder picture (S18) measures it: a 16px inset with the P&L lines 8 under the head's
// rule, each line 13px on 18, its figure before its name, the position and order lines in their own column at the end
// before the Hide P&L key;
// Long, the size and Short in three equal 32px columns 8 apart, the side keys raised with their words bold in the side's
// colour, the size a raised track with 24px − and +; the limit key on a 32px row of its own 8 under them; a rule 12 under it; price rows every 28px, the price centred in
// the body font at 13px; the last-price pill a key 24 tall and bold with 16px ends, as the reference's code draws it (issue 13829); the zoom keys two joined 34px boxes (the redesign's code, issue 13770).
test('desk at 1710x985: the ladder panel takes the redesign ladder picture measures', async ({ page }) => {
  await page.setViewportSize({ width: 1710, height: 985 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await page.getByTestId('perps-panel-add').click();
  await page.getByTestId('perps-gallery-depth').click();
  await page.keyboard.press('Escape');
  const panel = page.getByTestId('perps-depth');
  await expect(panel.getByTestId('perps-book-row').first()).toBeVisible();
  await expect(panel.getByTestId('perps-book-last')).toBeVisible();
  await expect(panel.getByTestId('perps-book-orders')).toBeVisible();

  if (process.env.PERPS_FIT_SHOTS) await panel.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/ladder-1710.png` });

  const m = await panel.evaluate((root) => {
    const q = (id) => root.querySelector(`[data-testid="${id}"]`);
    const box = (el) => el.getBoundingClientRect();
    const css = (el) => getComputedStyle(el);
    const head = root.querySelector(':scope > .pd-panel-head');
    const body = root.querySelector(':scope > .pd-panel-body');
    const pnl = q('perps-book-pnl');
    const openRow = q('perps-book-open-pnl').parentElement;
    const orders = q('perps-book-orders');
    const hide = q('perps-book-hide-pnl');
    const ordersLines = [...orders.children].map((el) => box(el).top);
    const sides = q('perps-book-sides');
    const long = q('perps-book-long');
    const short = q('perps-book-short');
    const limit = q('perps-book-long-limit');
    const size = q('perps-book-size');
    const [less, more] = size.querySelectorAll('button');
    const input = size.querySelector('input');
    const probe = (value) => {
      const el = document.createElement('span');
      el.style.color = value;
      sides.append(el);
      const colour = css(el).color;
      el.remove();
      return colour;
    };
    const row = q('perps-book-row');
    const price = row.querySelector('[data-testid="perps-book-price"]');
    const pill = root.querySelector('.lt-book-last-price');
    const [zoomOut, zoomIn] = [q('perps-book-zoom-out'), q('perps-book-zoom-in')];
    const ruleBelow = box(sides).bottom - parseFloat(css(sides).borderBottomWidth);
    return {
      bodyInset: [parseFloat(css(body).paddingLeft), parseFloat(css(body).paddingRight)],
      pnlFromRule: box(pnl).top - box(head).bottom,
      pnlType: [parseFloat(css(pnl).fontSize), parseFloat(css(pnl).lineHeight)],
      figureBeforeName: box(openRow.querySelector('dd')).right <= box(openRow.querySelector('dt')).left,
      hideAtEnd: Math.abs(box(hide).right - (box(body).right - parseFloat(css(body).paddingRight))),
      ordersBeforeHide: box(hide).left - box(orders).right,
      hideTop: box(hide).top - box(pnl).top,
      ordersBesideFigures: box(orders).top < box(pnl.querySelector('dl')).bottom && box(orders).left > box(openRow).left,
      ordersLines,
      position: !/No position|Position not read/.test(orders.textContent),
      keys: [long, size, short].map((el) => ({
        left: box(el).left,
        right: box(el).right,
        top: box(el).top,
        bottom: box(el).bottom,
        width: box(el).width,
        height: box(el).height,
      })),
      sideKeys: [long, short].map((el) => ({ weight: css(el).fontWeight, bg: css(el).backgroundColor, colour: css(el).color })),
      upText: probe('var(--lit-up-text)'),
      downText: probe('var(--lit-down-text)'),
      track: { bg: css(size).backgroundColor, height: box(size).height },
      steppers: [less, more].map((el) => [box(el).width, box(el).height]),
      input: { size: parseFloat(css(input).fontSize), align: css(input).textAlign },
      limit: { left: box(limit).left, right: box(limit).right, top: box(limit).top, height: box(limit).height },
      rule: { width: css(sides).borderBottomWidth, gap: ruleBelow - box(limit).bottom },
      rowHeight: box(row).height,
      price: { size: parseFloat(css(price).fontSize), family: css(price).fontFamily, align: css(price).textAlign },
      pill: { height: box(pill).height, weight: css(pill).fontWeight, pad: parseFloat(css(pill).paddingLeft) },
      zoom: [zoomOut, zoomIn].map((el) => ({
        left: box(el).left,
        right: box(el).right,
        width: box(el).width,
        height: box(el).height,
        border: css(el).borderTopWidth,
      })),
    };
  });
  const at = JSON.stringify(m);
  for (const inset of m.bodyInset) expect(inset, at).toBeCloseTo(16, 1);
  expect(m.pnlFromRule, at).toBeCloseTo(8, 0);
  expect(m.pnlType[0], at).toBeCloseTo(13, 1);
  expect(m.pnlType[1], at).toBeCloseTo(18, 1);
  expect(m.figureBeforeName, at).toBe(true);
  // The Hide P&L key at the end, the position and order lines just before it, as the picture draws them.
  expect(m.hideAtEnd, at).toBeLessThanOrEqual(1);
  expect(m.ordersBeforeHide, at).toBeCloseTo(8, 0);
  expect(m.hideTop, at).toBeCloseTo(0, 0);
  expect(m.ordersBesideFigures, at).toBe(true);
  // "No position" (when there is none) over the open orders, each its own 18px line.
  expect(m.ordersLines.length, at).toBe(m.position ? 1 : 2);
  for (let i = 1; i < m.ordersLines.length; i++) expect(m.ordersLines[i] - m.ordersLines[i - 1], at).toBeCloseTo(18, 0);

  const [long, size, short] = m.keys;
  for (const key of m.keys) {
    expect(key.height, at).toBeCloseTo(32, 0);
    expect(Math.abs(key.width - long.width), at).toBeLessThanOrEqual(1);
  }
  expect(size.left - long.right, at).toBeCloseTo(8, 0);
  expect(short.left - size.right, at).toBeCloseTo(8, 0);
  for (const key of m.sideKeys) {
    expect(key.weight, at).toBe('700');
    expect(key.bg, at).toBe(m.track.bg);
  }
  expect(m.sideKeys[0].colour, at).toBe(m.upText);
  expect(m.sideKeys[1].colour, at).toBe(m.downText);
  for (const [w, h] of m.steppers) {
    expect(w, at).toBeCloseTo(24, 0);
    expect(h, at).toBeCloseTo(24, 0);
  }
  expect(m.input.size, at).toBeCloseTo(13, 1);
  expect(m.input.align, at).toBe('center');
  // The limit key on its own 32px row 8 under them, across Long to Short.
  expect(m.limit.height, at).toBeCloseTo(32, 0);
  expect(m.limit.top - long.bottom, at).toBeCloseTo(8, 0);
  expect(Math.abs(m.limit.left - long.left), at).toBeLessThanOrEqual(1);
  expect(Math.abs(m.limit.right - short.right), at).toBeLessThanOrEqual(1);
  expect(m.rule, at).toEqual({ width: '1px', gap: expect.any(Number) });
  expect(m.rule.gap, at).toBeCloseTo(12, 0);

  expect(m.rowHeight, at).toBeCloseTo(28, 0);
  expect(m.price.size, at).toBeCloseTo(13, 1);
  expect(m.price.family, at).toMatch(/Manrope/);
  expect(m.price.align, at).toBe('center');
  expect(m.pill.height, at).toBeCloseTo(24, 0);
  expect(m.pill.weight, at).toBe('700');
  expect(m.pill.pad, at).toBeCloseTo(16, 1);

  const [out, into] = m.zoom;
  expect(out.width, at).toBeCloseTo(34, 0);
  expect(into.width, at).toBeCloseTo(33, 0);
  for (const key of m.zoom) {
    expect(key.height, at).toBeCloseTo(34, 0);
    expect(key.border, at).toBe('1px');
  }
  // Joined: the second box draws no edge at its start and stands on the first's (issue 14333).
  expect(Math.abs(into.left - out.right), at).toBeLessThanOrEqual(0.5);
});
