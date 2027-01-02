/** What the desk and the phone both say of a drawing and do to it: its signs, its line, where it stands. */
import type { ForAll } from './draw-asked.ts';
import { kindOf, toolOf, type Drawing, type Shape } from './drawings.ts';
import { fullTime } from './scale.ts';
import type { Stage } from './stage.ts';

const EYE = 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  LOCK = 'M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 0 1 ';
export const GLYPHS = {
  shown: EYE,
  hidden: EYE + 'M4 3l16 18',
  locked: LOCK + '7 0V11',
  open: LOCK + '6.700-1',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
} as const;

const DASHES = [
  ['solid', 'Solid', 'M3 12h18'],
  ['dash', 'Dashed', 'M3 12h4M10 12h4M17 12h4'],
  ['dot', 'Dotted', 'M4 12h.01M9.300 12h.01M14.700 12h.01M20 12h.01'],
] as const;
/** What is made of lines. The others say a figure, and that has one look. */
const LINED: readonly Shape[] = [
  'line',
  'ray',
  'extended',
  'level',
  'hray',
  'vertical',
  'channel',
  'box',
  'fib',
  'extension',
  'pitchfork',
  'brush',
];
export const lined = (d: Drawing): boolean => LINED.includes(kindOf(d));
/** The style after this one, and the width after this one. */
export function restyled(d: Drawing): { name: string; icon: string; wide: 1 | 2 | 3; dash: Partial<Drawing>; width: Partial<Drawing> } {
  const i = Math.max(
      0,
      DASHES.findIndex(([dash]) => dash === d.dash),
    ),
    wide = d.wide ?? 1;
  return {
    name: DASHES[i]![1],
    icon: DASHES[i]![2],
    wide,
    dash: { dash: DASHES[(i + 1) % DASHES.length]![0] },
    width: { wide: ((wide % 3) + 1) as 1 | 2 | 3 },
  };
}

export function forAll(stage: Stage, what: ForAll): void {
  if (what === 'remove') stage.dropAll();
  else if (what === 'hide' || what === 'show') stage.alterAll('hidden', what === 'hide');
  else stage.alterAll('locked', what === 'lock');
}
/** Where it stands, in as few figures as tell it from the next one. */
export function stands(d: Drawing, stage: Stage): string {
  const kind = kindOf(d),
    [a, b] = d.at;
  if (!a) return '';
  if (['vertical', 'dates', 'profile', 'vwap', 'brush'].includes(kind)) return fullTime(a.t, false, Date.now());
  return toolOf(kind)?.spots === 1 || !b ? stage.words(a.p) : `${stage.words(a.p)} → ${stage.words(b.p)}`;
}
