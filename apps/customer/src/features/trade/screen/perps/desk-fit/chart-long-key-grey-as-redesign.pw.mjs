import { connectDeskWallet, node, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Issue 12921, set beside the redesign's workspace and scanner pictures (shots/ S01, S03 at 1710x985): the chart strip's
// two keys are one grey, the same fill for both. Only the words tell them apart: Buy in the up colour, Short (Sell) in
// the muted grey of the position mark beside them. Measured on S01: both keys #2d2d2d on the #141414 panel, Buy's word
// #00c805, Sell's #8c8c8c, the position mark's icon #8c8c8c. In our colours: the raised fill, --lit-up and --lit-text-3.
const keysOf = (chart) =>
  chart.evaluate((root) => {
    const probe = document.createElement('span');
    root.append(probe);
    const token = (name) => {
      probe.style.color = `var(${name})`;
      return getComputedStyle(probe).color;
    };
    const tokens = { up: token('--lit-up'), muted: token('--lit-text-3') };
    probe.remove();
    const look = (id) => {
      const s = getComputedStyle(root.querySelector(`[data-testid="${id}"]`));
      return { fill: s.backgroundColor, word: s.color };
    };
    return { long: look('perps-chart-long'), short: look('perps-chart-short'), tokens };
  });

const expectRedesignKeys = (keys) => {
  const at = JSON.stringify(keys);
  expect(keys.long.fill, at).toBe(keys.short.fill);
  expect(keys.long.fill, at).not.toBe('rgba(0, 0, 0, 0)');
  expect(keys.long.word, at).toBe(keys.tokens.up);
  expect(keys.short.word, at).toBe(keys.tokens.muted);
};

test('desk at 1710x985: the chart strip draws Long and Short as one grey key each, told apart by their words, as S01 and S03 do (#12921)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985);
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('perps-chart-long')).toBeVisible();
  expectRedesignKeys(await keysOf(chart));
});

for (const [where, path, words] of [
  ['futures', '/trade/futures', ['Long', 'Short']],
  ['spot', '/trade/spot/PURR-USDC', ['Buy', 'Sell']],
])
  test(`${where} desk at 1440x900: the chart's ${words.join(' and ')} keys share the grey fill, the words telling them apart (#12921)`, async ({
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
    await expect(chart.getByTestId('perps-chart-long')).toHaveText(words[0]);
    await expect(chart.getByTestId('perps-chart-short')).toHaveText(words[1]);
    expectRedesignKeys(await keysOf(chart));
  });
