import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921, finding 11 of the picture review on 62bb771: the redesign's workspace picture (shots/ S01 at 1710x985)
// writes the focused candle's volume beside the chart's Volume word ("Volume 12.70 K"), in regular weight and the
// candle's direction colour, the figure starting 94 after the word's start (the word from 440, the figure from 534).
// Ours wrote the word alone. The figure is the readout's own V, so the two never disagree.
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
  test(`desk at ${width}x${height}: the chart's Volume word carries the candle's volume beside it, as S01 writes it (#12921)`, async ({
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
    expect(Math.abs(v.after - 94), at).toBeLessThanOrEqual(1);
    expect(v.level, at).toBeLessThanOrEqual(1);
  });
