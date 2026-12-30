/** What trades without somebody, as Search leads there. It opens the page and stops nothing: only a press on that page does. */
export const ALONE_TITLE = 'Stop what trades by itself';
export const ALONE_CALLED = [
  'stop everything',
  'stop it all',
  'stop all of it',
  'stop all',
  'turn everything off',
  'emergency stop',
  'panic',
  'what trades by itself',
  'what is trading by itself',
  "what's trading by itself",
  'what trades without me',
  'stop my ideas',
  'stop my bots',
  'kill switch',
  'autopilot',
];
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
