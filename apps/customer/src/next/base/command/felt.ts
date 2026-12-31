/**
 * Words that tell us something instead of asking for something: "weird: the stop jumped", "I hate this", "I wish I could …". They are read before anything
 * else, so that "bug: close btc did nothing" offers no close, and the row they get has the list to itself.
 */
import { kept, LOST, taken } from '../felt-here.ts';
import type { Row, Seen } from './rows.ts';

const THIS = String.raw`(?:this|that|it|something)(?:['’]?s| is| was| feels| felt| looks| looked)`;
/**
 * What they begin with. "Weird" and "bug" stand alone, "wrong" and its like only of a thing: "this is wrong". Behind it stands what they have to say.
 */
const BEGINS = [
    /^weird(?: just now)?(?=$|[\s:.,!?-])/i,
    new RegExp(
      String.raw`^${THIS} (?:(?:so|really|very|just|a bit|all) )?(?:weird|strange|broken|wrong|buggy|a bug)(?: just now)?(?=$|[\s:.,!?-])`,
      'i',
    ),
    /^bugs?(?=$|[\s:.,!-])/i,
    /^i (?:really |do )?(?:hate|wish)(?=$|[\s:])/i,
    /^(?:komisch|das (?:ist|war) (?:komisch|falsch|kaputt)|das stimmt nicht|ich (?:hasse|wünsch(?:t?e)?))(?=$|[\s:.,!-])/i,
  ],
  /** "Bug", and a coin of that name: without a colon it takes a sentence. */ COIN = /^bugs?(?!\s*:)(?:\s+\S+){0,2}$/i,
  WISH = /^(?:i (?:really |do )?wish|ich wünsch)/i;

/** What somebody has to tell us. `own`: the words behind the ones it begins with. Null: they ask for something else. */
export function feltIn(text: string): { own: string; wish: boolean } | null {
  const t = text.trim().replace(/\s+/g, ' '),
    begins = BEGINS.map((one) => one.exec(t)?.[0]).find(Boolean);
  if (!begins || COIN.test(t)) return null;
  return { own: t.slice(begins.length).replace(/^[\s:.,!?-]+/, ''), wish: WISH.test(t) };
}
/** The one row for it. Null: something else was typed, or nobody here would get it. */
export function feltRow(s: Seen, text: string): Row | null {
  const felt = feltIn(text),
    letters = s.plug.person?.letters;
  if (!felt || (!taken() && !letters)) return null;
  // Somebody who only presses Enter has said enough: the moment itself is kept. Only a wish has to say for what.
  const empty = !felt.own && felt.wish,
    said = text.trim();
  return {
    id: 'step:felt',
    title: 'Tell us',
    note:
      (felt.own || empty ? '' : 'Say in a line what it was, or just press Enter. ') +
      (kept()
        ? 'It goes to us with this page and your last minutes on it.'
        : taken()
          ? 'It goes to us with the page you are on.'
          : 'It goes to us as a letter.'),
    word: null,
    thing: { is: 'step' },
    off: empty ? 'Say what you wish for, then press Enter.' : null,
    means: `felt|${said}`,
    typed: true,
    acts: [
      {
        id: 'felt',
        title: 'Send',
        do: {
          to: 'work',
          words: 'Sending…',
          // The desk says it in its own line. Home and the phone say it in the list, which then goes by itself.
          run: () =>
            import('../felt.ts')
              .then((m) => m.send(said, s.here, letters))
              .catch(() => LOST)
              .then((a) => ({ to: 'told', ...a, ...(s.host.owns ? { stays: true as const } : {}) })),
        },
      },
    ],
  };
}
