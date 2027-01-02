/** Where the chart of the recorded trade stood when they went on. What it does from there is in `land.ts`, which comes with the next screen. */
let from: number | null = null;
const chart = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('.tn-hour')].find((x) => x.offsetParent !== null);

/** Asked right before the next screen: where does it stand now? */
export function carry(): void {
  from = chart()?.getBoundingClientRect().top ?? null;
}
/** Asked once, by the screen that came. */
export function stood(): number | null {
  const was = from;
  from = null;
  return was;
}
