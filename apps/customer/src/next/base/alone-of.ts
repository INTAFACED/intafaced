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

let asked = 0,
  last: { readonly list: boolean } | null = null;
const watchers = new Set<() => void>();
const came = (list: boolean): void => {
  last = { list };
  for (const tell of watchers) tell();
};
/** Which page of the lab somebody came for. The room stays as they left it, so whoever comes for one of its pages by name says which. */
export const aloneAsked = {
  /** How often somebody came for the list. */
  read: (): number => asked,
  /** The last ask: for the list, or for the page where an idea is tested. Another one every time. Null: nobody asked yet. */
  last: (): { readonly list: boolean } | null => last,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  ask(): void {
    asked++;
    came(true);
  },
  /** They came for the page where an idea is tested, so the list doesn't stay over it. */
  test: (): void => came(false),
};
