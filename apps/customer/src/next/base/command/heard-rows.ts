/**
 * The rows of a sentence that a model on our server read. It only says what was meant: each order was made into a line of our own, so its row, its sums and its
 * review are those of a typed line. While it is being read no order that was guessed from the words stands there to be pressed.
 */
import type { Said } from '../../plug.ts';
import type { HeardOrder, HeardSentence } from '../../plug/heard.ts';
import { isSpokenChoice, type Group, type Row } from './rows.ts';
import { asksMissed, asksNext } from './question-words.ts';

/** "3.600": thirty-six hundred to one half of the world, three and a bit to the other. */
const TWO_WAYS = /(?<![\d.,])[1-9]\d{0,2}\.\d{3}(?![\d.,])/;
/** Money that moves, by a name or to an own place. Whom somebody sends money to is nobody else's business. */
const MOVES = /^(?:money|sale|move|send)/;
/** What the app says of these itself holds more than words: a picture, or what happened meanwhile. */
const OWN_ANSWER = (text: string): boolean => /^what\b.*\bif\b/i.test(text) || asksMissed(text) || asksNext(text);

/** Whether the list says all there is to say about these words, so that nobody has to read them again. */
export function isClear(groups: readonly Group[], text: string): boolean {
  const said = text.trim(),
    words = said.split(/\s+/).length,
    rows = groups.flatMap((g) => g.rows),
    first = rows[0];
  if (words < 3 || OWN_ANSWER(said)) return true;
  if (rows.some((r) => MOVES.test(r.id) || r.named || r.id === 'said' || r.thing.is === 'look') || isSpokenChoice(rows)) return true;
  if (first?.picture) return true;
  if (TWO_WAYS.test(said)) return false;
  if (first?.typed && !first.off) return words <= 5;
  return rows.some((r) => r.thing.is === 'line' && r.thing.said.exact === true && r.thing.from !== 'slip');
}
/** A row that acts on what the words were taken for. Beside a sentence that is still being read it has no place. */
const acts = (r: Row): boolean =>
  r.thing.is === 'line' || r.thing.is === 'more' || !!r.typed || /^(?:line|question|act|step|spoken)(?::|$)/.test(r.id);

const TITLE = 'What you mean';
const stands = (id: string, title: string, note: string, off: string | null): Row => ({
  id,
  title,
  note,
  word: null,
  thing: { is: 'step' },
  off,
  means: `${id}|${title}`,
  heard: true,
});
const READING = stands('heard', 'Reading what you mean…', '', 'One moment.');

export interface Made {
  /** A line of our own as its row. Null: it can't be read any more. */
  line(line: string): Row | null;
  /** One that no line can say. */
  draft(said: Said): Row;
  /** What a line that lacks something can go on with, each as a whole line. */
  more(row: Row): readonly Row[];
  /** The sentence with this answer behind it. */
  reply(line: string, title: string): Row;
}

/** Null: the list stays as it is without all this. */
export function heardRows(heard: HeardSentence | null, usual: readonly Group[], text: string, make: Made): readonly Group[] | null {
  if (heard?.is === 'nothing' || heard?.is === 'off') return null;
  const beside = usual.flatMap((g) => {
    const rows = g.rows.filter((r) => !acts(r));
    return rows.length ? [{ title: g.title, rows }] : [];
  });
  if (!heard || heard.is === 'reading') return [{ title: TITLE, rows: [READING] }, ...beside];
  if (heard.is === 'answer') return [{ title: 'Answer', rows: [{ ...stands('question', heard.say, '', null), acts: [] }] }];
  const orders = heard.orders.flatMap((o: HeardOrder, i) => {
    const row = o.said ? make.draft(o.said) : make.line(o.line);
    if (!row) return [];
    const { soundAlike, ...rest } = row;
    // Each stands for itself: two alerts are two rows, and the screens know the first by the name of its kind.
    return [
      {
        ...rest,
        ...(soundAlike && heard.orders.length === 1 ? { soundAlike } : {}),
        id: i ? `${row.id}:${i + 1}` : row.id,
        heard: true as const,
      },
    ];
  });
  if (heard.is === 'orders') {
    const more = orders.length === 1 ? make.more(orders[0]!).map((r) => ({ ...r, heard: true as const })) : [];
    return orders.length
      ? [
          { title: orders.length > 1 ? 'Each has its own review' : 'Trade', rows: orders },
          ...(more.length ? [{ title: 'Go on with', rows: more }] : []),
        ]
      : null;
  }
  const replies = heard.replies.map((r) => ({ ...make.reply(`${text.trim().replace(/[.,;:!?]+$/, '')}, ${r}`, r), heard: true as const }));
  return [
    { title: 'One question', rows: [{ ...stands('question', heard.say, '', null), acts: [] }] },
    ...(orders.length || replies.length ? [{ title: 'Pick one, or go on typing', rows: [...orders, ...replies] }] : []),
  ];
}
