import { useEventListener } from '../../../../shared/outside';

const RESTS_ON_A_ROW_MS = 60;

const EXPECTED = 'market-expected';
const expected = new EventTarget();

export function marketExpected(symbol: string): void {
  expected.dispatchEvent(new CustomEvent(EXPECTED, { detail: symbol }));
}

export function useMarketExpected(on: boolean, run: (symbol: string) => void): void {
  useEventListener<CustomEvent<string>>(on ? expected : null, EXPECTED, ({ detail }) => run(detail));
}

const marketUnder = (target: EventTarget | null): string | null =>
  target instanceof Element
    ? (target.closest<HTMLElement>('tr[data-symbol], li[data-symbol], [role="option"][data-symbol]')?.dataset.symbol ?? null)
    : null;

export function watchRowsForTheNextMarket(room: HTMLElement): () => void {
  let resting: ReturnType<typeof setTimeout> | undefined;
  let over: string | null = null;
  const rests = (event: Event) => {
    const symbol = marketUnder(event.target);
    if (symbol === over) return;
    over = symbol;
    clearTimeout(resting);
    if (symbol !== null) resting = setTimeout(() => marketExpected(symbol), RESTS_ON_A_ROW_MS);
  };
  const atOnce = (event: Event) => {
    const symbol = marketUnder(event.target);
    if (symbol !== null) marketExpected(symbol);
  };
  room.addEventListener('pointerover', rests, { passive: true });
  room.addEventListener('pointerdown', atOnce, { passive: true, capture: true });
  room.addEventListener('focusin', rests, { passive: true });
  return () => {
    clearTimeout(resting);
    room.removeEventListener('pointerover', rests);
    room.removeEventListener('pointerdown', atOnce, { capture: true });
    room.removeEventListener('focusin', rests);
  };
}
