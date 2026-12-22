import { describe, expect, it } from 'vitest';
import type { ChartApi } from '../../../charts';
import { airFor, giveAir } from './chart-air';

// Catches: candles pressed against the scale in a small chart, or half an ultrawide chart left empty; any number type-checks.
it('the newest candle keeps 13% of the plot, never under 44 or over 84, and less in a small chart', () => {
  expect([300, 575, 655, 2400].map((plot) => airFor(plot, 4))).toEqual([44, 75, 84, 84]);
  expect([360, 480].map((plot) => airFor(plot, 2))).toEqual([47, 56]);
  expect([240, 300].map((plot) => airFor(plot, 1))).toEqual([31, 36]);
  expect([180, 300, 900].map((plot) => airFor(plot, 0))).toEqual([12, 18, 20]);
});

describe('a chart given other air', () => {
  const chartAt = (position: number, from = 0) => {
    const view = { position, barSpacing: 8, air: 44, fits: 0 };
    const scale: Partial<ReturnType<ChartApi['timeScale']>> = {
      options: () => ({ barSpacing: view.barSpacing, rightOffsetPixels: view.air }),
      scrollPosition: () => view.position,
      scrollToPosition: (to) => void (view.position = to),
      getVisibleLogicalRange: () => ({ from, to: 90 }),
      fitContent: () => void (view.fits += 1),
      applyOptions: ({ rightOffsetPixels }) => {
        view.air = rightOffsetPixels as number;
        view.position = view.air / view.barSpacing;
      },
    };
    const chart: Partial<ChartApi> = { timeScale: () => scale as ReturnType<ChartApi['timeScale']> };
    return { view, host: { chart: chart as ChartApi } };
  };

  // Catches: a chart the trader scrolled back, or drew over the newest candle by hand, thrown to the newest candle when its panel is resized; the library's own option moves the view.
  it('stays where the trader scrolled it', () => {
    for (const position of [-120, 1, 40]) {
      const { view, host } = chartAt(position);
      giveAir(host, 84, false);
      expect(view).toMatchObject({ position, air: 84 });
    }
  });

  // Catches: a picked range losing its first candles to the air, or a chart opened on an interval squeezed to other widths; both show their first candle, so only the pick tells them apart.
  it('fits a picked range again, and leaves an interval’s candles as wide as they opened', () => {
    const picked = chartAt(44 / 8);
    giveAir(picked.host, 84, true);
    expect(picked.view).toMatchObject({ air: 84, fits: 1 });
    const opened = chartAt(44 / 8);
    giveAir(opened.host, 84, false);
    expect(opened.view).toMatchObject({ air: 84, position: 10.5, fits: 0 });
  });
});
