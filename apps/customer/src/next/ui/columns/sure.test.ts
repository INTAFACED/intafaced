/** The words over a stop and a target, before the press and after it. */
import { expect, it } from 'vitest';
import { guarded } from './sure.tsx';

// Catches: "Hold to set the target" and "Your target stands" for a target that was taken away.
it('never says of a stop or a target that was taken away that it stands', () => {
  const says = (stop: string, target: string) => Object.values(guarded({ do: 'protect', market: 'SOL-PERP', stop, target }));
  expect(says('keep', 'none')).toEqual(['Take the target away', 'The target is gone']);
  expect(says('none', 'keep')).toEqual(['Take the stop away', 'The stop is gone']);
  expect(says('none', 'none')).toEqual(['Take the stop and the target away', 'The stop and the target are gone']);
  expect(says('keep', '70')).toEqual(['Set the target', 'Your target stands']);
  expect(says('entry', 'keep')).toEqual(['Set the stop', 'Your stop stands']);
  expect(says('50', '70')).toEqual(['Set the stop and the target', 'Your stop and the target stand']);
  expect(says('50', 'none')).toEqual(['Change the stop and the target', 'Your stop and the target are changed']);
});
