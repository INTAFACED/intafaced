import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const volumeOf = (chart) =>
  chart.evaluate((root) => {
    const colourOf = (token) => {
      const probe = document.createElement('span');
      root.append(probe);
      probe.style.color = `var(${token})`;
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    };
    const line = root.querySelector('[data-testid="perps-chart-volume"]');
    const word = line.querySelector('.volume-head > span:first-child');
    const figure = line.querySelector('[data-testid="pc-volume-value"]');
    if (!figure) return { figure: null };
    const s = getComputedStyle(figure);
    const range = document.createRange();
    range.selectNodeContents(word);
    const wordBox = range.getBoundingClientRect();
    const figureBox = figure.getBoundingClientRect();
    const direction = figure.getAttribute('data-direction');
    return {
      figure: figure.textContent,
      readout: root.querySelector('[data-testid="pc-volume"] b')?.textContent ?? null,
      weight: s.fontWeight,
      colour: s.color,
      want: colourOf(direction === 'up' ? '--lit-up-text' : direction === 'down' ? '--lit-down-text' : '--lit-text-2'),
      after: figureBox.left - wordBox.left,
      level: Math.abs(figureBox.top + figureBox.height / 2 - (wordBox.top + wordBox.height / 2)),
    };
  });

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: the chart's Volume word carries the candle's volume close beside it, in one row (#12921)`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    await expect(chart.getByTestId('pc-volume-value')).toBeVisible();
    const v = await volumeOf(chart);
    const at = JSON.stringify(v);
    expect(v.figure, at).toMatch(/\d/);
    expect(v.figure, at).toBe(v.readout);
    expect(v.weight, at).toBe('400');
    expect(v.colour, at).toBe(v.want);
    expect(v.after, at).toBeGreaterThanOrEqual(40);
    expect(v.after, at).toBeLessThanOrEqual(60);
    expect(v.level, at).toBeLessThanOrEqual(1);
  });
