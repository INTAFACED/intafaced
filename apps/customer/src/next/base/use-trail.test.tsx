// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useTrail } from './use-trail.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Catches: a page that draws and counts a new stop from the price of now while nobody has changed the one that stands (#22040).
it('stands where it stands until its distance changes, and keeps its distance when that is counted in dollars', () => {
  let now!: ReturnType<typeof useTrail>;
  const Page = ({ stands }: { stands: string | null }) => {
    now = useTrail({
      offered: true,
      side: 'long',
      stop: { trail: { by: 'percent', away: '2' } },
      stands,
      mark: '60',
      step: () => '0.001',
    });
    return null;
  };
  const root = createRoot(document.createElement('div'));
  act(() => root.render(<Page stands="59.02" />));
  expect([now.at, now.changed]).toEqual(['59.02', false]);
  act(() => now.away('1'));
  expect([now.at, now.changed]).toEqual(['59.4', true]);
  act(() => now.follow(true));
  expect(now.at).toBe('59.02');
  act(() => now.countIn('price'));
  expect(now.trail).toEqual({ by: 'price', away: '1.2' });
  // It guards only a part: a new one takes its place and begins at the price of now.
  act(() => now.follow(true));
  act(() => root.render(<Page stands={null} />));
  expect(now.at).toBe('58.8');
  act(() => root.unmount());
});
