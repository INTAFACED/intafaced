import { expect, test } from '@playwright/test';
import { connectDeskWallet, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const LEAST = { 'order-entry': [255, 330], chart: [228, 146], depth: [172, 146], tape: [172, 146] };

const cell = (page, id) => page.locator('.sm-cell').filter({ has: page.getByTestId(id) });
const boxOf = async (locator) => {
  const { x, y, width, height } = await locator.boundingBox();
  return [x, y, width, height].map(Math.round);
};
const cells = (page) =>
  page.locator('.sm-cell').evaluateAll((all) =>
    all.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: el.querySelector('.pd-slot').dataset.panel, type: el.dataset.kind, x, y, width, height };
    }),
  );
const still = (page) =>
  page.waitForFunction(() =>
    document.getAnimations().every((one) => !(one.effect?.target instanceof Element && one.effect.target.matches('.pd-slot, .pd-drop'))),
  );

async function expectWhole(page) {
  await still(page);
  const all = await cells(page);
  const canvas = await page.locator('.sm-canvas').boundingBox();
  const faults = [];
  let area = 0;
  for (const a of all) {
    const [w, h] = LEAST[a.type] ?? [182, 146];
    if (a.width < w - 1 || a.height < h - 1) faults.push(`${a.id} is ${Math.round(a.width)}x${Math.round(a.height)}`);
    area += (a.width + 4) * (a.height + 4);
    for (const b of all)
      if (
        a.id < b.id &&
        Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 &&
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1
      )
        faults.push(`${a.id} over ${b.id}`);
  }
  expect(faults).toEqual([]);
  expect(area / ((canvas.width + 4) * (canvas.height + 4))).toBeCloseTo(1, 2);
}

async function hold(page, id) {
  const at = await page.getByTestId(id).evaluate((panel) => {
    const head = panel.querySelector('.pd-panel-head, .chart-header');
    const box = head.getBoundingClientRect();
    for (let x = box.left + 30; x < box.right; x += 4) {
      const y = box.top + box.height / 2;
      const el = document.elementFromPoint(x, y);
      if (el && head.contains(el) && !el.closest('button, input, a, label, .pd-head-search, .pd-head-tabs > *')) return { x, y };
    }
    return null;
  });
  expect(at, `${id} has somewhere to hold it by`).not.toBeNull();
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
}
const over = async (page, id, across, down) => {
  const box = await page.getByTestId(id).boundingBox();
  await page.mouse.move(box.x + box.width * across, box.y + box.height * down, { steps: 8 });
};
const outline = (page) => page.getByTestId('perps-drop');
const size = (page) => page.getByTestId('perps-ticket').filter({ visible: true }).getByRole('textbox', { name: /^Size/ });
const shot = (page, name) =>
  process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/widgets-${name}.png` }) : undefined;
const remove = async (page, id) => {
  await page.getByTestId(id).getByRole('button', { name: 'Panel menu' }).click();
  await page.getByRole('menuitem', { name: 'Remove panel' }).click();
  await expect(page.locator('.sm-cell').getByTestId(id)).toHaveCount(0);
};
const card = async (page, type) => {
  await page.getByTestId('perps-panel-add').click();
  return page.getByTestId(`perps-gallery-${type}`);
};
const shares = async (page) => {
  const [all, canvas] = [await cells(page), await page.locator('.sm-canvas').boundingBox()];
  const share = (part, whole) => Math.round((part / whole) * 200) / 2;
  return all
    .map((one) => {
      const across = [share(one.x - canvas.x, canvas.width), share(one.width, canvas.width)];
      return [one.id, ...across, share(one.y - canvas.y, canvas.height), share(one.height, canvas.height)].join(' ');
    })
    .sort();
};
const sorted = (all) => all.map(({ id, x, y, width, height }) => [id, ...[x, y, width, height].map(Math.round)].join(' ')).sort();

for (const [w, h] of SIZES)
  test(`desk at ${w}: the ticket is dragged, dropped, put back by Escape, removed and brought back with its order still typed`, async ({
    page,
  }) => {
    await openDesk(page, w, h);
    await size(page).fill('0.01');
    await expectWhole(page);
    const before = sorted(await cells(page));
    await shot(page, `start-${w}`);

    await hold(page, 'perps-ticket');
    await over(page, 'perps-chart', 0.1, 0.5);
    await expect(outline(page)).toBeVisible();
    await expect(page.getByTestId('perps-held')).toContainText('Left of Chart');
    await expectWhole(page);
    const landing = await boxOf(outline(page));
    expect(await boxOf(cell(page, 'perps-ticket')), 'the ticket already stands inside its outline').toEqual(landing);
    await shot(page, `ticket-over-chart-${w}`);
    await page.keyboard.press('Escape');
    await still(page);
    await page.mouse.up();
    await expect(outline(page)).toHaveCount(0);
    expect(sorted(await cells(page))).toEqual(before);

    await hold(page, 'perps-ticket');
    await over(page, 'perps-chart', 0.1, 0.5);
    await expect(outline(page)).toBeVisible();
    await page.mouse.up();
    await expect(outline(page)).toHaveCount(0);
    await expectWhole(page);
    expect(await boxOf(cell(page, 'perps-ticket')), 'it lands exactly where the outline was').toEqual(landing);
    await expect(size(page)).toHaveValue('0.01');
    const after = sorted(await cells(page));

    await remove(page, 'perps-ticket');
    await expectWhole(page);
    await (await card(page, 'order-entry')).click();
    await expect(cell(page, 'perps-ticket')).toBeVisible();
    await expectWhole(page);
    expect(sorted(await cells(page)), 'it comes back where it was').toEqual(after);
    await expect(size(page)).toHaveValue('0.01');

    const kept = await shares(page);
    await page.reload();
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect.poll(() => shares(page), 'a reload keeps every widget its place and share of the desk').toEqual(kept);
    await expectWhole(page);
  });

for (const [w, h] of SIZES)
  test(`desk at ${w}: the records and the side rail move like any other widget, and one is dragged out of the gallery`, async ({
    page,
  }) => {
    await openDesk(page, w, h);
    const [account, markets] = [await boxOf(cell(page, 'perps-account')), await boxOf(cell(page, 'perps-markets'))];
    await hold(page, 'perps-account');
    await over(page, 'perps-markets', 0.5, 0.5);
    await expect(page.getByTestId('perps-held')).toContainText('Swap with Markets');
    await page.mouse.up();
    await expectWhole(page);
    expect(await boxOf(cell(page, 'perps-account'))).toEqual(markets);
    expect(await boxOf(cell(page, 'perps-markets'))).toEqual(account);

    await hold(page, 'perps-blotter');
    const canvas = await page.locator('.sm-canvas').boundingBox();
    await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + 3, { steps: 8 });
    await expect(page.getByTestId('perps-held')).toContainText('Above the whole desk');
    await shot(page, `records-to-the-top-${w}`);
    await page.mouse.up();
    await expectWhole(page);
    expect((await boxOf(cell(page, 'perps-blotter')))[2]).toBe(Math.round(canvas.width));

    const social = await card(page, 'social');
    await social.hover();
    await page.mouse.down();
    await over(page, 'perps-chart', 0.5, 0.85);
    await expect(page.getByTestId('perps-gallery')).toHaveCount(0);
    await expect(page.getByTestId('perps-held')).toContainText('Below Chart');
    await expectWhole(page);
    await shot(page, `from-the-gallery-${w}`);
    const landing = await boxOf(outline(page));
    await page.mouse.up();
    await expect(page.getByTestId('social-widget')).toBeVisible();
    await expectWhole(page);
    expect(await boxOf(cell(page, 'social-widget'))).toEqual(landing);
    await shot(page, `rearranged-${w}`);
  });

for (const [w, h] of SIZES)
  test(`desk at ${w}: one edge between two widgets follows the pointer, and Escape puts it back`, async ({ page }) => {
    await openDesk(page, w, h);
    await expectWhole(page);
    const [chart, account] = [await boxOf(cell(page, 'perps-chart')), await boxOf(cell(page, 'perps-account'))];
    const before = sorted(await cells(page));
    const edge = page.getByRole('separator').and(page.locator('.sm-divider.cols'));
    const boxes = await edge.evaluateAll((all) => all.map((el) => el.getBoundingClientRect().x + el.getBoundingClientRect().width / 2));
    const at = boxes.findIndex((x) => Math.abs(x - chart[0]) < 6);
    const grip = await edge.nth(at).boundingBox();
    const from = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (const moved of [20, 41, 63]) {
      await page.mouse.move(from.x + moved, from.y);
      const now = await boxOf(cell(page, 'perps-chart'));
      expect(Math.abs(now[0] - chart[0] - moved), `${moved}px along`).toBeLessThanOrEqual(7);
      expect(Math.abs(now[0] + now[2] - chart[0] - chart[2]), 'its other edge holds still').toBeLessThanOrEqual(1);
    }
    await expectWhole(page);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    expect(sorted(await cells(page))).toEqual(before);
    await edge.nth(at).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await boxOf(cell(page, 'perps-account')))[2]).toBeGreaterThan(account[2] + 10);
    await expectWhole(page);
  });

test('desk at 1440: Enter on a widget’s handle, the arrow keys and Enter again put it anywhere, and each place is said', async ({
  page,
}) => {
  await openDesk(page, 1440, 900);
  const before = sorted(await cells(page));
  const grip = page.getByTestId('perps-markets').getByRole('button', { name: /^Move the Markets/ });
  const said = page.getByTestId('perps-drag-said');
  await grip.focus();
  await page.keyboard.press('Enter');
  await expect(said).toContainText('Arrow keys choose a place');
  await page.keyboard.press('ArrowRight');
  await expect(said).toContainText(/(Left of|Right of|Above|Below|Swap with) /);
  await shot(page, 'by-keyboard-1440');
  await page.keyboard.press('Escape');
  await still(page);
  expect(sorted(await cells(page))).toEqual(before);
  await expect(grip).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(said).toContainText('Markets moved');
  await expectWhole(page);
  expect(sorted(await cells(page))).not.toEqual(before);
  await expect(grip).toBeFocused();
});

for (const [w, h] of SIZES)
  test(`desk at ${w}: charts are added one by one until the desk is full, and each stays readable`, async ({ page }) => {
    await openDesk(page, w, h);
    if (w === 1440) for (const id of ['perps-account', 'perps-markets', 'perps-depth', 'perps-blotter']) await remove(page, id);
    const charts = page.locator('.sm-cell[data-kind="chart"]');
    for (let n = await charts.count(); n < 16; n += 1) {
      await (await card(page, 'chart')).click();
      await expect(charts).toHaveCount(n + 1);
    }
    await expectWhole(page);
    await shot(page, `sixteen-charts-${w}`);
  });
