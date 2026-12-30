/**
 * What stands under a card that is still being read must not jump when the answer is there: a finger is on its way to it. So the card is as high from
 * the start as it was at the last visit, for this person, on a screen of this width. It says nothing itself: it goes into the card, as its last child.
 */
import { useMemo, useRef, type JSX } from 'react';
import { known } from './trail.ts';
import { useOnLayout, useOn } from './kept.ts';
import { useKnown, usePlug } from './kit.tsx';
import { usePart } from '../../base/use-live.ts';

type Size = readonly [wide: number, high: number];
/** What comes a moment behind the answer (a second line, a sign) belongs to the height as well. */
const SETTLES_MS = 900;

/** Whether there were open trades at the last visit, for as long as nobody knows yet whether there still are. Their cards then stand from the start. */
export function useExpected(): boolean {
  const plug = usePlug(),
    kept = useMemo(() => plug.kept?.('had-trades', false), [plug]),
    had = useKnown(kept),
    open = usePart(plug.positions, (all) => all.length > 0),
    now = open.is === 'known' ? open.value : null;
  useOn([now, kept], () => {
    if (now !== null && kept && known(kept.read()) !== now) kept.set(now);
  });
  return open.is === 'loading' && had === true;
}

export function Holds({ name, waits }: { name: string; waits: boolean }): JSX.Element {
  const plug = usePlug(),
    kept = useMemo(() => plug.kept?.<Size | null>(`height-${name}`, null), [plug, name]),
    self = useRef<HTMLElement>(null);
  useOnLayout([waits, kept], () => {
    const card = self.current?.parentElement,
      was = kept && known(kept.read());
    if (!card || !waits || !was || was[0] !== card.offsetWidth) return;
    card.style.minHeight = `${was[1]}px`;
    return () => void (card.style.minHeight = '');
  });
  useOn([waits, kept], () => {
    if (waits || !kept) return;
    const t = setTimeout(() => {
      const card = self.current?.parentElement;
      if (!card?.offsetHeight) return;
      const was = known(kept.read());
      if (was?.[0] !== card.offsetWidth || was[1] !== card.offsetHeight) kept.set([card.offsetWidth, card.offsetHeight]);
    }, SETTLES_MS);
    return () => clearTimeout(t);
  });
  return <i hidden ref={self} />;
}
export const PlantDialog = () => <dialog open>x</dialog>;
