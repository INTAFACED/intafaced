// Scratch measurement. Totals only, never element data or input values.
export const totals = {
  coastFrames: 0,
  coastPast3s: 0,
  coastPast10s: 0,
  coastCapped: 0,
  coastElapsed: 0,
  coastSimulation: 0,
  coastEnd: 0,
  coastEndMs: 0,
  sheetBlur: 0,
  gpuMasked: 0,
  depthOff: 0,
  flow0: 0,
  flow1: 0,
  flow2: 0,
  flow3: 0,
  gap0: 0,
  gap1: 0,
  gap2: 0,
  gap3: 0,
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

let pending = 0,
  since = 0,
  previous = -1;
let wasCoasting = false;
let sheets: 0 | 1 | 2 | 3 = 0;
export function covered(held: boolean): void {
  since = held ? performance.now() : 0;
  wasCoasting = false;
}
export function coast(now: number, dt: number, held: boolean, running: boolean, flow: boolean): void {
  if (previous >= 0 && pending && !document.hidden) {
    const gap = now - previous;
    totals[`flow${sheets}`]++;
    totals[`gap${sheets}`] += gap;
    if (held && wasCoasting) {
      totals.coastElapsed += gap;
      totals.coastSimulation += dt;
      if (gap > 80) totals.coastCapped++;
    }
  }
  if (held && since && running && flow) {
    totals.coastFrames++;
    if (now - since > 3000) totals.coastPast3s++;
    if (now - since > 10000) totals.coastPast10s++;
  }
  if (held && since && !running && wasCoasting) {
    totals.coastEnd++;
    totals.coastEndMs += now - since;
  }
  wasCoasting = held && running;
  previous = now;
  pending = flow && running ? 1 : 0;
  sheets = depth === 0 ? 0 : depth === 1 ? 1 : depth === 2 ? 2 : 3;
}
