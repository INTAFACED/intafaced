import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 12921, set beside the redesign's workspace picture (shots/ S01 at 1710x985): the chart's Volume word is plain
// bold text in the main text colour, straight on the panel, with no pill behind it. Measured on S01: the word 38.5 wide
// with an 8px ascender (about 11px type), white on the #141414 panel with the panel's own grey under it, its first
// letter in line with the Buy key's start above it. In our colours and font: 11px, 700, --lit-text, no fill.
const wordOf = (chart) =>
  chart.evaluate((root) => {
    const probe = document.createElement('span');
    root.append(probe);
    probe.style.color = 'var(--lit-text)';
    const text = getComputedStyle(probe).color;
    probe.remove();
    const word = root.querySelector('[data-testid="perps-chart-volume"] > span');
    const s = getComputedStyle(word);
    const range = document.createRange();
    range.selectNodeContents(word);
    return {
      size: parseFloat(s.fontSize),
      weight: s.fontWeight,
      colour: s.color,
      text,
      fill: s.backgroundColor,
      textStart: range.getBoundingClientRect().left,
      keyStart: root.querySelector('[data-testid="perps-chart-long"]').getBoundingClientRect().left,
    };
  });

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: the chart's Volume word is plain bold text on the panel, as S01 draws it (#12921)`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const chart = page.getByTestId('perps-chart');
    await expect(chart.getByTestId('perps-chart-volume')).toBeVisible();
    const word = await wordOf(chart);
    const at = JSON.stringify(word);
    expect(word.size, at).toBeCloseTo(11, 1);
    expect(word.weight, at).toBe('700');
    expect(word.colour, at).toBe(word.text);
    expect(word.fill, at).toBe('rgba(0, 0, 0, 0)');
    expect(Math.abs(word.textStart - word.keyStart), at).toBeLessThanOrEqual(1);
  });
