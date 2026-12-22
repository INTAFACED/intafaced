import { connectDeskWallet, openTradeDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const panelsOf = (frame) =>
  frame.locator('section.pd-panel').evaluateAll((els) =>
    Object.fromEntries(
      els
        .map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return [el.getAttribute('data-testid'), [x, y, width, height].map(Math.round)];
        })
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );

function tiled(panels, windowHeight) {
  const boxes = Object.entries(panels)
    .map(([id, [x, y, width, height]]) => ({ id, x, y, width, height }))
    .filter((b) => b.y < windowHeight);
  const overlaps = [];
  for (const a of boxes)
    for (const b of boxes) {
      if (a.id >= b.id) continue;
      const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (across > 1 && down > 1) overlaps.push(`${a.id} over ${b.id}`);
    }
  const left = Math.min(...boxes.map((b) => b.x));
  const top = Math.min(...boxes.map((b) => b.y));
  const right = Math.max(...boxes.map((b) => b.x + b.width));
  const bottom = Math.max(...boxes.map((b) => b.y + b.height));
  const gaps = [];
  for (let y = top + 0.5; y < bottom; y += 4)
    for (let x = left + 0.5; x < right; x += 4) {
      const inside = boxes.some((b) => x >= b.x - 1.5 && x <= b.x + b.width + 1.5 && y >= b.y - 1.5 && y <= b.y + b.height + 1.5);
      if (!inside && gaps.length < 5) gaps.push(`${Math.round(x)},${Math.round(y)}`);
    }
  return { overlaps, gaps };
}

test('desk at 1440x900: dragging the order column’s edge resizes the panels either side with no gap or overlap, and a reload keeps the sizes', async ({
  page,
}) => {
  await openTradeDesk(page, 1440, 900);
  const frame = page.getByTestId('perps-frame');
  const panels = () => panelsOf(frame);
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;
  await expect.poll(async () => Object.keys(await panels()).length).toBeGreaterThan(1);
  await expect(page.getByTestId('perps-layout-lost')).toHaveCount(0);
  const before = await panels();
  expect(tiled(before, 900)).toEqual({ overlaps: [], gaps: [] });

  const border = frame.getByRole('separator', { name: 'Resize the order column' });
  const edge = await border.boundingBox();
  expect(edge, 'the order column’s edge is drawn').toBeTruthy();
  const at = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
  const valueBefore = Number(await border.getAttribute('aria-valuenow'));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 60, at.y, { steps: 6 });
  await page.mouse.move(at.x - 120, at.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => Number(await border.getAttribute('aria-valuenow'))).toBeLessThan(valueBefore);
  await expect.poll(panels).not.toEqual(before);
  const after = await panels();
  await shot('edge-dragged');

  const ends = (edge) => Math.abs(edge - at.x) <= 6;
  const changed = { before: [], after: [] };
  for (const [id, [x, y, width, height]] of Object.entries(before)) {
    expect(after[id], `${id} still drawn`).toBeTruthy();
    const [, y2, width2, height2] = after[id];
    expect([y2, height2], `${id} keeps its rows`).toEqual([y, height]);
    if (ends(x + width)) changed.before.push(width2 - width);
    else if (ends(x)) changed.after.push(width2 - width);
    else expect(Math.abs(width2 - width), `${id} stands away from the edge and keeps its width`).toBeLessThanOrEqual(2);
  }
  expect(changed.before.length, 'a panel before the edge resized').toBeGreaterThan(0);
  expect(changed.after.length, 'a panel after the edge resized').toBeGreaterThan(0);
  for (const grew of changed.after) expect(grew).toBeGreaterThan(40);
  for (const lost of changed.before)
    for (const grew of changed.after) expect(Math.abs(lost + grew), 'what one side gives the other takes').toBeLessThanOrEqual(2);
  expect(tiled(after, 900)).toEqual({ overlaps: [], gaps: [] });

  await page.reload();
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect.poll(panels, { timeout: 15_000 }).toEqual(after);
  await shot('edge-kept');
});
