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

/** `run`: the one idea at work that somebody came for, by its number. */
type Asked = { readonly list: boolean; readonly run?: string };
let asked = 0,
  last: Asked | null = null;
const watchers = new Set<() => void>();
const came = (to: Asked): void => {
  last = to;
  for (const tell of watchers) tell();
};
/** Which page of the lab somebody came for. The room stays as they left it, so whoever comes for one of its pages by name says which. */
export const aloneAsked = {
  /** How often somebody came for the list. */
  read: (): number => asked,
  /** The last ask: for the list, for one idea at work, or for the page where an idea is tested. Another one every time. Null: nobody asked yet. */
  last: (): Asked | null => last,
  watch: (tell: () => void): (() => void) => (watchers.add(tell), () => void watchers.delete(tell)),
  ask(): void {
    asked++;
    came({ list: true });
  },
  /** They came for the page where an idea is tested, so the list doesn't stay over it. */
  test: (): void => came({ list: false }),
  /** A message about one idea at work led here, or its line on another page. */
  run: (id: string): void => came({ list: false, run: id }),
};
