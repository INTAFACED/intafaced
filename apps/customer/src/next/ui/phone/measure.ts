// Scratch measurement. Totals only, never element data or input values.
export const totals = {
  phone: 0,
  phoneLayoutMs: 0,
  sheet: 0,
  sheetLayoutMs: 0,
  pool: 0,
  bare: 0,
  software: 0,
  liquid: 0,
  liquidFlow: 0,
  liquidMs: 0,
  heldPaint: 0,
  lens: 0,
  lensMs: 0,
  copyMs: 0,
  lensSheet: 0,
  lensDock: 0,
  lensFrames: 0,
  lensReadMs: 0,
  sheetMoves: 0,
  sheetIntendedMs: 0,
  sheetElapsedMs: 0,
  screenBlur: 0,
  frames0: 0,
  ms0: 0,
  frames1: 0,
  ms1: 0,
  frames2: 0,
  ms2: 0,
  frames3: 0,
  ms3: 0,
};
let depth = 0;
export function layers(n: number): void {
  depth = n;
}
let last = 0;
export function sample(now: number): void {
  if (now === last) return;
  const gap = now - last;
  last = now;
  // Only consecutive lens callbacks during motion and input, across all lenses.
  if (gap <= 0 || gap >= 800) return;
  const level = depth === 0 ? 0 : depth === 1 ? 1 : depth === 2 ? 2 : 3;
  totals[`frames${level}`]++;
  totals[`ms${level}`] += gap;
}
export function watch(): () => void {
  const send = (): void => {
    console.info('PHONECOUNTS ' + JSON.stringify(totals));
    for (const k of Object.keys(totals) as (keyof typeof totals)[]) totals[k] = 0;
  };
  const timer = setInterval(send, 4000);
  addEventListener('pagehide', send);
  const first = document.querySelector('.ph .float');
  if (first && getComputedStyle(first, '::before').backdropFilter.includes('blur')) totals.screenBlur++;
  return () => {
    clearInterval(timer);
    removeEventListener('pagehide', send);
    send();
  };
}
