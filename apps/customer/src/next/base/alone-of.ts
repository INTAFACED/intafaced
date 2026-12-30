/** What trades without somebody, as Search leads there. It opens the page and stops nothing: only a press on that page does. */
export const ALONE_TITLE = 'Stop what trades by itself';
export const ALONE_CALLED = ['stop everything', 'stop all', 'what trades by itself', 'kill switch', 'autopilot'];
export const ALONE_ALSO = 'strategies ideas running bots automatic repeated buys agents assistants off panic halt';

let asked = 0;
const watchers = new Set<() => void>();
export const aloneAsked = {
  /** Which time it was. Another number, and somebody just came for it. */
  read: (): number => asked,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  ask(): void {
    asked++;
    for (const tell of watchers) tell();
  },
};
