/**
 * The rows of a sentence that a model on our server read. It only says what was meant: each order was made into a line of our own, so its row, its sums and its
 * review are those of a typed line. While it is being read no order that was guessed from the words stands there to be pressed.
 */
import type { Said } from '../../plug.ts';
import { answered, NO_STOP, type HeardOrder, type HeardSentence } from '../../plug/heard.ts';
import { GO_ON, isSpokenChoice, type Group, type Row } from './rows.ts';
import { termsOf } from './terms.ts';
import { asksMissed, asksNext } from './question-words.ts';

/** "3.600": thirty-six hundred to one half of the world, three and a bit to the other. */
const TWO_WAYS = /(?<![\d.,])[1-9]\d{0,2}\.\d{3}(?![\d.,])/;
/** Money that moves, by a name or to an own place. Whom somebody sends money to is nobody else's business. */
const MOVES = /^(?:money|sale|move|send)/;
/** "Move 5,000 from my free cash into the BNB trade": it goes to nobody. */
const INTO_TRADE =
  /\b(?:in|into|to|auf) (?:the|my|den|die|das|meinen?) (?:[\p{L}\d&]+ ){0,2}(?:trade|position)\b(?! \p{L}*(?:partner|fair|buddy))/iu;
/** "Move my bnb bid down to 430": an order of theirs is moved, and no money. */
const ORDER_MOVES = /^(?:\S+ ){0,4}(?:bids?|orders?|offers?|stops?|targets?|limits?|gebote?|ziel)\b(?!.*@).*\d/i;
/** What the app says of these itself holds more than words: a picture, or what happened meanwhile. */
const OWN_ANSWER = (text: string): boolean =>
  // "What if it falls to my stop" names no figure, and a picture of twenty percent would be an answer to something else.
  // "What if we run it on 10x, go ahead" is a wish.
  (/^what\b.*\bif\b/i.test(text) && /\d|percent|half|double/i.test(text) && !/\d\s?x\b|\bleverage|\bgo ahead\b/i.test(text)) ||
  asksMissed(text) ||
  asksNext(text);

/** So many words are an order in short, which our own reader knows. Anybody who says more tells something, and has it read. */
const SHORT = 5;
/** A line in the short form that the app itself writes: "short NFLX-PERP $600 3x no stop". It means one thing, however long it is. */
const IN_SHORT = new RegExp(
  `^(?:long|short|buy|sell|close|if)(?: (?:long|short|buy|sell|close|falls|rises|to|at|no|stop|target|risk|exactly|[A-Za-z0-9:]+-[A-Z]+|\\$?\\d[\\d.,]*(?:%|x|r)?))+$`,
);
/** Our own reader says itself what is wrong with "isolated" and "in four orders". */
const TELLS = /^(?:An order goes in at once|Isolated or cross)/;
/** Whether the list says all there is to say about these words, so that nobody has to read them again. */
export function isClear(groups: readonly Group[], text: string): boolean {
  const said = text.trim(),
    words = said.split(/\s+/).length,
    rows = groups.flatMap((g) => g.rows),
    first = rows[0];
  if (words < 3 || OWN_ANSWER(said)) return true;
  if (
    rows.some((r) => (MOVES.test(r.id) && !INTO_TRADE.test(said) && !(r.off && ORDER_MOVES.test(said))) || r.named) ||
    isSpokenChoice(rows)
  )
    return true;
  if (IN_SHORT.test(said) && / \S+-[A-Z]+(?: |$)/.test(said)) return rows.some((r) => r.thing.is === 'line' || !!r.typed);
  // "SOL 5x isolated" has a place in a line of ours, and none in what a model answers.
  if (first?.thing.is === 'line' && (!first.off || TELLS.test(first.off)) && termsOf(said).length) return true;
  if (words > SHORT || TWO_WAYS.test(said)) return false;
  return !!first?.picture || (!!first?.typed && !first.off) || rows.some((r) => r.id === 'said' || r.thing.is === 'look');
}
/** A row that acts on what the words were taken for. Beside a sentence that is still being read it has no place. */
const acts = (r: Row): boolean =>
  r.thing.is === 'line' || r.thing.is === 'more' || !!r.typed || /^(?:line|question|act|step|spoken)(?::|$)/.test(r.id);

const TITLE = 'What you mean';
/** Its own review refuses it until then, for the money or the coins that aren't there yet. */
export const NOT_YET = 'Do the ones before it first.';
const AFTER = 'can go once the ones before it are done';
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
  /** The sentence with this answer behind it. */
  reply(line: string, title: string): Row;
}

/** Null: the list stays as it is without all this. */
export function heardRows(heard: HeardSentence | null, usual: readonly Group[], text: string, make: Made): readonly Group[] | null {
  if (heard?.is === 'nothing') return null;
  // Our own reader's list, without what it would add to an order that says it all: a target or a price that nobody named.
  if (heard?.is === 'off')
    return usual.some((g) => g.rows.some((r) => r.thing.is === 'line' && !r.off && !r.thing.missing))
      ? usual.filter((g) => g.title !== GO_ON)
      : null;
  const beside = usual.flatMap((g) => {
    const rows = g.rows.filter((r) => !acts(r));
    return rows.length ? [{ title: g.title, rows }] : [];
  });
  if (!heard || heard.is === 'reading') return [{ title: TITLE, rows: [READING] }, ...beside];
  if (heard.is === 'answer') return [{ title: 'Answer', rows: [{ ...stands('question', heard.say, '', null), acts: [] }] }];
  if (heard.is === 'ask') {
    const titleOf = (reply: string): string => {
        const it = heard.either ? heard.settled?.[reply] : null;
        return it?.is === 'orders'
          ? it.orders
              .map((o) => {
                const row = o.said ? make.draft(o.said) : make.line(o.line);
                return row ? [row.title, row.note].filter(Boolean).join(', ') : (o.title ?? o.line);
              })
              .join(' + ')
          : reply;
      },
      replies = heard.replies.map((r) => ({ ...make.reply(answered(text, r), titleOf(r)), heard: true as const }));
    return [
      { title: 'One question', rows: [{ ...stands('question', heard.say, '', null), acts: [] }] },
      ...(replies.length ? [{ title: 'Pick one, or go on typing', rows: replies }] : []),
    ];
  }
  const made = heard.orders.map((o) => (o.said ? make.draft(o.said) : make.line(o.line)));
  if (made.every((r) => !r)) return null;
  let refused = false;
  const orders = heard.orders.map((o: HeardOrder, i) => {
    const own = made[i],
      unread = !own || (own.thing.is === 'line' && !own.thing.said.draft),
      id = own?.id ?? 'line',
      title = own && !(unread && o.title) ? own.title : (o.title ?? o.line),
      // An order that can't go yet stays in the list, and leads nowhere: who sees one of two believes that it was all, and what is
      // to be paid with a sale that isn't there would go out of other money.
      row =
        o.after && (refused || (unread && o.title))
          ? stands(id, title, own?.thing.is === 'line' && own.thing.said.draft ? own.note : '', NOT_YET)
          : (own ?? stands(id, title, '', 'This one can’t be read.')),
      { soundAlike, ...rest } = row;
    // One that only lacks its stop puts money in and sets none free.
    refused ||= !!row.off && !o.lacks;
    // Each stands for itself: two alerts are two rows, and the screens know the first by the name of its kind.
    return {
      ...rest,
      ...(soundAlike && heard.orders.length === 1 ? { soundAlike } : {}),
      id: i ? `${row.id}:${i + 1}` : row.id,
      ...(o.after && row.off !== NOT_YET ? { note: [row.note, AFTER].filter(Boolean).join(' · ') } : {}),
      heard: true as const,
    };
  });
  // Nothing they didn't say stands there to be picked: no stop somewhere else, no other amount.
  const bare = heard.orders.filter((o) => o.lacks).length;
  return [
    { title: orders.length > 1 ? 'Each has its own review' : 'Trade', rows: orders },
    ...(bare
      ? [
          {
            title: 'Pick one, or go on typing',
            rows: [
              {
                ...make.reply(answered(text, NO_STOP), bare > 1 ? 'With no stop on any of them' : 'With no stop'),
                heard: true as const,
              },
            ],
          },
        ]
      : []),
  ];
}
