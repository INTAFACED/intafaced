import { connectDeskWallet, node, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 12921, set beside the redesign's workspace and scanner pictures (shots/ S01, S03 at 1710x985): the chart foot ends
// on the lock and the word "Auto-scale" beside it, 13px bold. Measured on S01: the lock's middle at 1177, the word from
// 1190 to 1256, 24 before the tile's edge at 1280. The lock key stays the reference's 36-wide key (issue 13769); the word
// is its label, so pressing the word presses the key, and the key's name is the word.
const footOf = (chart) =>
  chart.evaluate((panel) => {
    const foot = panel.querySelector('.chart-footer');
    const key = panel.querySelector('[data-testid="perps-chart-autoscale"]');
    const icon = key.querySelector('svg').getBoundingClientRect();
    const word = [...foot.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent.trim() === 'Auto-scale');
    const box = word.getBoundingClientRect();
    const style = getComputedStyle(word);
    return {
      footEnd: foot.getBoundingClientRect().right,
      keyWidth: Math.round(key.getBoundingClientRect().width),
      lockMiddle: icon.left + icon.width / 2,
      word: { left: box.left, right: box.right, width: box.width, font: `${style.fontSize} ${style.fontWeight}`, colour: style.color },
    };
  });

test('desk at 1710x985: the chart foot shows the word Auto-scale beside its lock, as S01 measures it, and the word presses the key (#12921)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985);
  const chart = page.getByTestId('perps-chart');
  const key = chart.getByTestId('perps-chart-autoscale');
  await expect(key).toHaveAttribute('aria-pressed', 'true');
  await expect(chart.getByRole('button', { name: 'Auto-scale', exact: true })).toHaveAttribute('data-testid', 'perps-chart-autoscale');

  const on = await footOf(chart);
  const at = JSON.stringify(on);
  expect(on.keyWidth, at).toBe(36);
  // The word is drawn, not only read out: a 13px bold word as wide as S01's 66.
  expect(on.word.font, at).toBe('13px 700');
  expect(on.word.width, at).toBeGreaterThan(55);
  expect(on.word.left - on.lockMiddle, at).toBeGreaterThanOrEqual(11.5);
  expect(on.word.left - on.lockMiddle, at).toBeLessThanOrEqual(14.5);
  expect(on.footEnd - on.word.right, at).toBeGreaterThanOrEqual(21.5);
  expect(on.footEnd - on.word.right, at).toBeLessThanOrEqual(25.5);

  // A drag on the price axis turns auto-scale off: the word dims with its lock; a press on the word turns it on again.
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  const box = await plot.boundingBox();
  const x = box.x + box.width - 20;
  const y = box.y + box.height * 0.4;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 60, { steps: 6 });
  await page.mouse.move(x, y + 120, { steps: 6 });
  await page.mouse.up();
  await expect(key).toHaveAttribute('aria-pressed', 'false');
  const off = await footOf(chart);
  expect(off.word.colour, JSON.stringify({ on, off })).not.toBe(on.word.colour);
  const keyBox = await key.boundingBox();
  await page.mouse.click(off.word.left + off.word.width / 2, keyBox.y + keyBox.height / 2);
  await expect(key).toHaveAttribute('aria-pressed', 'true');
});

// A chart narrower than the word's room (the spot desk at 1440, its book beside it) keeps the foot inside its own column:
// every part whole, Auto-scale never running past the chart into the book, and the key still named Auto-scale.
for (const [where, path] of [
  ['futures', '/trade/futures'],
  ['spot', '/trade/spot/PURR-USDC'],
])
  test(`${where} desk at 1440x900: the chart foot, Auto-scale included, lies whole inside the chart's column (#12921)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto(path);
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const chart = page.getByTestId('perps-chart');
    await expect(chart.locator('.chart-footer')).toBeVisible();
    await expect(chart.getByRole('button', { name: 'Auto-scale', exact: true })).toHaveAttribute('data-testid', 'perps-chart-autoscale');
    const foot = await chart.evaluate((panel) => {
      const column = panel.querySelector('.pdc-main').getBoundingClientRect();
      const row = panel.querySelector('.chart-footer');
      const drawn = [...row.querySelectorAll('*')].filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 2 && box.height > 2 && getComputedStyle(el).visibility !== 'hidden';
      });
      const parts = drawn
        .filter((el) => el.children.length === 0 && el.textContent.trim() !== '')
        .map((el) => {
          const box = el.getBoundingClientRect();
          return { text: el.textContent.trim(), left: box.left, right: box.right, cut: el.scrollWidth > el.clientWidth + 1 };
        });
      return { start: column.left, end: column.right, spill: row.scrollWidth - row.clientWidth, parts };
    });
    const at = JSON.stringify(foot);
    expect(foot.spill, at).toBeLessThanOrEqual(0);
    for (const part of foot.parts) {
      expect(part.cut, `${part.text} cut: ${at}`).toBe(false);
      expect(part.left, `${part.text}: ${at}`).toBeGreaterThanOrEqual(foot.start - 0.5);
      expect(part.right, `${part.text}: ${at}`).toBeLessThanOrEqual(foot.end + 0.5);
    }
  });
