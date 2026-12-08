import { connectDeskWallet, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

/** Each panel's place and size, by its test id, rounded to the pixel. */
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

/**
 * The panels tile the room their layout spans: no two share a pixel, and every point of the room is inside a panel or on
 * the 1px border between two (a step of 4px, 1.5px of give for the border and rounding). The room is the window's: a panel
 * below the window (Trade's order ticket, issue 13830) is the last column's own second window, outside it.
 */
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

// Issue 13832: a panel's edge dragged with the pointer resizes it and its neighbours, the desk still whole, and the sizes
// are kept after a reload. Before, no browser test dragged an edge (the gallery test only adds and docks panels).
test('desk at 1440x900: dragging the order column’s edge resizes the panels either side with no gap or overlap, and a reload keeps the sizes', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const frame = page.getByTestId('perps-frame');
  const panels = () => panelsOf(frame);
  const shot = (name) =>
    process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-1440.png` }) : undefined;
  await expect.poll(async () => Object.keys(await panels()).length).toBeGreaterThan(1);
  const before = await panels();
  expect(tiled(before, 900)).toEqual({ overlaps: [], gaps: [] });

  // The order column's edge, dragged 120px towards the start with the pointer.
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

  // The panels before the edge narrowed and those after it widened, by the same amount; none moved up or down.
  const side = (x) => (x < at.x ? 'before' : 'after');
  const changed = { before: [], after: [] };
  for (const [id, [x, y, width, height]] of Object.entries(before)) {
    expect(after[id], `${id} still drawn`).toBeTruthy();
    const [, y2, width2, height2] = after[id];
    expect([y2, height2], `${id} keeps its rows`).toEqual([y, height]);
    if (width2 !== width) changed[side(x + width / 2)].push(width2 - width);
  }
  expect(changed.before.length, 'a panel before the edge resized').toBeGreaterThan(0);
  expect(changed.after.length, 'a panel after the edge resized').toBeGreaterThan(0);
  for (const grew of changed.before) expect(grew).toBeLessThan(0);
  for (const grew of changed.after) expect(grew).toBeGreaterThan(0);
  expect(Math.abs(changed.before[0] + changed.after[0])).toBeLessThanOrEqual(2);
  expect(Math.abs(changed.after[0])).toBeGreaterThan(40);
  expect(tiled(after, 900)).toEqual({ overlaps: [], gaps: [] });

  // Kept: after a reload every panel has the size the drag left.
  await page.reload();
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect.poll(panels, { timeout: 15_000 }).toEqual(after);
  await shot('edge-kept');
});
