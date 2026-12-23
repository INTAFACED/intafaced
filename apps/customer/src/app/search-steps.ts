import { useState } from 'react';
import { usePreviewOnDesk } from '../shared/desk-preview';
import { useTimeout } from '../shared/outside';

/** What an order, an exit, an alert or a payment can begin with. While a person may be typing one, the chart stays where it is. */
const BEGINS_AN_ASK =
  'buy long purchase sell short close exit flatten cancel stop protect tell alert notify remind ping if when half all move deposit withdraw send'.split(
    ' ',
  );
const TYPED_RESTS_MS = 220;

export function mayBeginAnAsk(typed: string): boolean {
  const first = typed.trim().toLowerCase().split(/\s+/)[0] ?? '';
  return /^[$@.\d]/.test(first) || BEGINS_AN_ASK.some((word) => word.startsWith(first));
}

/**
 * Shows the chosen market row on the desk's chart: at once for an arrow or the pointer, and after a short rest for a name that is typed.
 * A row that is no market, and a name that is still being typed, leave the chart on the market it shows. An order that is asked for gives
 * the desk its own chart back, because the answer is about that one.
 */
export function useStepsOnChart({
  on,
  openedWith,
  typed,
  asks,
  market,
}: {
  on: boolean;
  /** The words that already stood here when the window opened, as long as nobody typed. */
  openedWith: string | null;
  typed: string;
  asks: boolean;
  market: string | null;
}): { stepped: () => void; shown: string | null } {
  const [steppedIn, setSteppedIn] = useState<string | null>(null);
  const [rested, setRested] = useState<string | null>(null);
  useTimeout(() => setRested(typed), rested === typed ? null : TYPED_RESTS_MS, typed);
  const named = rested === typed && typed !== openedWith && !mayBeginAnAsk(typed);
  const [last, setLast] = useState<string | null>(null);
  const names = typed === '' || steppedIn === typed || named ? market : null;
  const shown = on && !asks ? (names ?? last) : null;
  if (shown !== last) setLast(shown);
  usePreviewOnDesk(shown);
  return { stepped: () => setSteppedIn(typed), shown };
}
