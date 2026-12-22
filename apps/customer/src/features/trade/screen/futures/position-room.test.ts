import { expect, it } from 'vitest';
import { ROW_STEPS, stepFor } from './position-room';

const tierAt = (width: number, needs: readonly (number | undefined)[] = []) => ROW_STEPS[stepFor(width, needs)]!;

// Catches: a panel one pixel short of a layout keeping it, so the close key is cut at the edge; widths are plain numbers, so no type sees a threshold move.
it('gives each panel width the layout its figures fit in', () => {
  expect([1489, 1479, 1056, 1055, 800, 799, 560, 559, 360, 359, 0].map((width) => tierAt(width).tier)).toEqual([
    'one',
    'two',
    'two',
    'mid',
    'mid',
    'small',
    'small',
    'narrow',
    'narrow',
    'stack',
    'stack',
  ]);
});

// Catches: a long price pushing the close key out of a panel that is wide enough on paper; only the measured width knows, and every other case draws short figures.
it('steps down early for what it measured, a word first, then one column at a time', () => {
  const needs: number[] = [];
  const seen: string[] = [];
  for (let i = 0; i < 5; i++) {
    const at = stepFor(1133, needs);
    seen.push(`${ROW_STEPS[at]!.tier}${ROW_STEPS[at]!.brief ? ' brief' : ''} without ${ROW_STEPS[at]!.out.slice(3).join(' ')}`);
    needs[at] = 1200;
  }
  expect(seen).toEqual([
    'two without ',
    'two brief without ',
    'mid brief without value',
    'mid brief without value unrealised-pct',
    'mid brief without value unrealised-pct entry',
  ]);
  expect(tierAt(1300, [undefined, undefined, 1200]).tier).toBe('two');
});
