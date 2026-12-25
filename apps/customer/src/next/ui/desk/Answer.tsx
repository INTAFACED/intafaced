/** What the search says where no row fits the words: a question about the person's own account gets its answer, everything else "No matches". */
import type { Plug } from '../../plug';
import type { Told } from '../../plug/rest';
import { dollars } from '../../base/dollars.ts';
import { namedIn } from '../glass/stage-ask.ts';
import { cash, Pair, tone, useFeed, usePlug, val } from './core';

/** "Fees this week" asks what was paid then, and never what a trade would cost. */
const SHORT =
  /^(?:fees|funding) (?:paid )?(?:in |on |over )?(?:the )?(?:this|last|past|previous|today|yesterday|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/i;
/** Asked about everybody, the account would answer another question. */
const OWN = /\b(i|my|me|mine|we|our)\b/i;
const COSTS = /\b(fees?|funding)\b/i;

/** The account's own answer, the same as the rest of the app gives. Null: it has none to these words. */
function answerOf(p: Plug, text: string): Told | null {
  const short = SHORT.test(text);
  if (text.length < 6 || !p.rest || !(short || OWN.test(text))) return null;
  const told = p.rest.told(short ? `what did I pay in ${text}` : text);
  if (!told || !(told.lines.length || told.title.startsWith('No ')) || told.title === 'I can’t answer that yet') return null;
  // about one coin, an answer that doesn't name it is the sum of all of them
  const about = namedIn(p, text)[0];
  return !about || JSON.stringify([told.title, told.lines]).includes(about.symbol) ? told : null;
}

export function Answer({ text, clear }: { text: string; clear: () => void }) {
  const p = usePlug(),
    asked = text.trim(),
    // what was paid is read from these, and only while somebody watches them
    fills = useFeed(p.fills),
    events = useFeed(p.events),
    told = answerOf(p, asked);
  if (told)
    return (
      <div className="inkAnswer" role="status">
        <b>{dollars(told.title)}</b>
        {told.lines.map((line, i) => (
          <Pair key={i} name={dollars(line.words)}>
            {line.amount === undefined ? dollars(line.text ?? '') : <span className={tone(line.amount)}>{cash(line.amount, true)}</span>}
          </Pair>
        ))}
        <small>From your own account, as it is now.</small>
      </div>
    );
  const reading =
    !!p.rest &&
    val(p.who.read())?.as === 'person' &&
    COSTS.test(asked) &&
    (SHORT.test(asked) || OWN.test(asked)) &&
    (fills.is === 'loading' || events.is === 'loading');
  return <div className="pending">{reading ? 'Reading your account…' : <button onClick={clear}>No matches · Clear search</button>}</div>;
}
