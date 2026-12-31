import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Targets } from '../../base/use-targets.ts';
import { TargetList } from './target-list.tsx';

const nothing = () => {};
const targets: Targets = {
  offered: true,
  full: false,
  left: '50',
  fields: [{ at: '120', percent: '50' }],
  draft: null,
  more: nothing,
  set: nothing,
  drop: nothing,
  clear: nothing,
  pull: nothing,
};
const read = (ahead: boolean) =>
  renderToStaticMarkup(
    <TargetList targets={targets} parts={[{ at: '120', size: '0.5', makes: '5', ...(ahead ? { ahead: true as const } : {}) }]} />,
  );

// Catches: what a target makes from the price of now, read as what it makes from the entry.
it('says from where the amount of a part is counted, also where no sum stands beside it', () => {
  expect(read(true)).toContain('+$5.00 from now');
  expect(read(false)).not.toContain('from now');
  expect(read(true)).toContain('50% has no target.');
});
