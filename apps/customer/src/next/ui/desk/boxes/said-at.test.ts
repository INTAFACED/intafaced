import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { saidAt } from './said-at.ts';

const area = { w: 1400, h: 860 },
  list = { x: 590, y: 610, w: 580, h: 250 },
  charts = [0, 350, 700, 1050].flatMap((x) => [0, 305].map((y) => ({ x, y, w: 346, h: 301 })));
// Catches: the line about a scan covers the last rows of the scanner, which are then neither read nor pressed (#23652).
it('stands on a chart and never on a list, and says where there is no chart', () => {
  const at = saidAt(charts, area)!;
  expect(area.h - at.bottom).toBeLessThanOrEqual(list.y);
  expect(at).toEqual({ left: 700, bottom: 266 });
  expect(saidAt([{ x: 0, y: 0, w: 1400, h: 860 }], area)).toEqual({ left: 700, bottom: 12 });
  expect(saidAt([{ x: 0, y: 0, w: 400, h: 860 }], area)).toEqual({ left: 200, bottom: 12 });
  expect(saidAt([], area)).toBeNull();
});
// Catches: the rule that hides a small chart's tools takes the menu that is open among them with it (#23652).
it('hides the tools of a small chart and no menu that is open', () => {
  const css = readFileSync(new URL('./boxes.css', import.meta.url), 'utf8'),
    [, kept] = /\.tools\s*> :is\(button, span, div\):not\(([^)]*)\) \{\s*opacity: var\(--chart-tools, 0\)/.exec(css)!;
  expect(kept!.split(',').map((one) => one.trim())).toContain('[popover]');
});
