import { deskRoles, openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const rangesOf = (chart) =>
  chart.getByTestId('perps-chart-ranges').evaluate((row) =>
    [...row.querySelectorAll('button')].map((key) => {
      const style = getComputedStyle(key);
      return {
        word: key.innerText.trim(),
        font: `${style.fontSize} ${style.fontWeight}`,
        colour: style.color,
        on: key.getAttribute('aria-pressed'),
      };
    }),
  );
const textColour = (page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--lit-text)';
    document.querySelector('[data-testid="perps-chart"]').append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });

// Catches: the chart foot's ranges in another type than the desk's labels, or a picked range no brighter than the rest
test('desk at 1710x985: the chart foot writes All, and a picked range is bright where the rest stay muted', async ({ page }) => {
  await openDesk(page, 1710, 985);
  const roles = await deskRoles(page);
  const chart = page.getByTestId('perps-chart');
  const bright = await textColour(page);

  const first = await rangesOf(chart);
  const at = JSON.stringify({ bright, first });
  expect(
    first.map((r) => r.word),
    at,
  ).toEqual(['1D', '1W', '1M', '3M', 'YTD', '1Y', '5Y', 'All']);
  for (const r of first) expect(r.font, at).toBe(`${roles.label} ${roles.key}`);
  expect(new Set(first.map((r) => r.colour)).size, at).toBe(1);
  expect(first[0].colour, at).not.toBe(bright);

  await chart.getByTestId('perps-chart-ranges').getByRole('button', { name: /^1D,/ }).click();
  await expect(chart.getByTestId('perps-chart-ranges').getByRole('button', { name: /^1D,/ })).toHaveAttribute('aria-pressed', 'true');
  const picked = await rangesOf(chart);
  const then = JSON.stringify({ bright, picked });
  expect(picked[0].colour, then).toBe(bright);
  expect(picked[0].font, then).toBe(`${roles.label} ${roles.key}`);
  for (const r of picked.slice(1)) expect(r.colour, then).toBe(first[1].colour);
});
