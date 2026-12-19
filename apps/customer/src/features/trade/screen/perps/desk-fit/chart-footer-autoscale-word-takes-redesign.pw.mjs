import { connectDeskWallet, deskRoles, node, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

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

// Catches: the word Auto-scale cut, drawn over its lock or off the end of the chart's foot, or the word no longer pressing the key
test('desk at 1710x985: the chart foot shows the word Auto-scale whole beside its lock, and the word presses the key', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const roles = await deskRoles(page);
  const chart = page.getByTestId('perps-chart');
  const key = chart.getByTestId('perps-chart-autoscale');
  await expect(key).toHaveAttribute('aria-pressed', 'true');
  await expect(chart.getByRole('button', { name: 'Auto-scale', exact: true })).toHaveAttribute('data-testid', 'perps-chart-autoscale');

  const on = await footOf(chart);
  const at = JSON.stringify(on);
  expect(on.keyWidth, at).toBe(36);
  expect(on.word.font, at).toBe(`${roles.label} ${roles.key}`);
  expect(on.word.width, at).toBeGreaterThan(55);
  expect(on.word.left - on.lockMiddle, at).toBeGreaterThanOrEqual(11.5);
  expect(on.word.left - on.lockMiddle, at).toBeLessThanOrEqual(14.5);
  expect(Math.abs(on.footEnd - on.word.right - roles.pad), at).toBeLessThanOrEqual(1);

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

// Catches: a foot key added past the room the 487-wide chart has (S01's 5Y), where the interval favourites then lie over
for (const [where, path, signedIn] of [
  ['futures', '/trade/futures', true],
  ['spot', '/trade/spot/PURR-USDC', true],
  ['signed-out home', '/', false],
])
  test(`${where} desk at 1440x900: the chart foot, Auto-scale included, lies whole inside the chart's column (#12921)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, {
      signedIn,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.goto(path);
    if (signedIn) await connectDeskWallet(page);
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
      const keys = [...row.querySelectorAll('button, a')]
        .filter((el) => drawn.includes(el))
        .map((el) => {
          const box = el.getBoundingClientRect();
          return { name: el.getAttribute('aria-label') ?? el.textContent.trim(), left: box.left, right: box.right };
        })
        .sort((a, b) => a.left - b.left);
      return { start: column.left, end: column.right, spill: row.scrollWidth - row.clientWidth, parts, keys };
    });
    const at = JSON.stringify(foot);
    expect(foot.spill, at).toBeLessThanOrEqual(0);
    for (const part of foot.parts) {
      expect(part.cut, `${part.text} cut: ${at}`).toBe(false);
      expect(part.left, `${part.text}: ${at}`).toBeGreaterThanOrEqual(foot.start - 0.5);
      expect(part.right, `${part.text}: ${at}`).toBeLessThanOrEqual(foot.end + 0.5);
    }
    for (const [before, after] of foot.keys.slice(0, -1).map((key, i) => [key, foot.keys[i + 1]]))
      expect(after.left, `${after.name} over ${before.name}: ${at}`).toBeGreaterThanOrEqual(before.right - 0.5);
  });
