import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921, set beside the redesign's workspace and scanner pictures (shots/ S01, S03 at 1710x985): the chart foot's
// ranges read 1D 1W 1M 3M YTD 1Y 5Y All, "All" in its own case, never "ALL"; each 13px bold. With no range picked (S01) every
// range is the same muted grey; a picked range (S03's 1D) is drawn in the main text colour, the others muted.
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

test('desk at 1710x985: the chart foot writes All as S01 does, and a picked range is bright where the rest stay muted (#12921)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985);
  const chart = page.getByTestId('perps-chart');
  const bright = await textColour(page);

  const first = await rangesOf(chart);
  const at = JSON.stringify({ bright, first });
  expect(
    first.map((r) => r.word),
    at,
  ).toEqual(['1D', '1W', '1M', '3M', 'YTD', '1Y', '5Y', 'All']);
  for (const r of first) expect(r.font, at).toBe('13px 700');
  expect(new Set(first.map((r) => r.colour)).size, at).toBe(1);
  expect(first[0].colour, at).not.toBe(bright);

  await chart.getByTestId('perps-chart-ranges').getByRole('button', { name: /^1D,/ }).click();
  await expect(chart.getByTestId('perps-chart-ranges').getByRole('button', { name: /^1D,/ })).toHaveAttribute('aria-pressed', 'true');
  const picked = await rangesOf(chart);
  const then = JSON.stringify({ bright, picked });
  expect(picked[0].colour, then).toBe(bright);
  expect(picked[0].font, then).toBe('13px 700');
  for (const r of picked.slice(1)) expect(r.colour, then).toBe(first[1].colour);
});
