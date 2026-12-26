/** What the search says where no row fits the words: a question about the person's own account gets its answer, everything else "No matches". */
import { useEffect, useState } from 'react';
import { questionsOn } from '../../base/command/account-question.ts';
import { soundsLikeQuestion } from '../../base/command/question-words.ts';
import type { Live, Plug } from '../../plug';
import type { Told } from '../../plug/rest';
import { dollars } from '../../base/dollars.ts';
import { notPaid, paidThen } from '../../base/paid-then.ts';
import { asksSafe, namedIn } from '../glass/stage-ask.ts';
import type { toldOf } from '../glass/stage-told.ts';
import { cash, Pair, tone, useFeed, usePlug, val } from './core';

const LOADING = { is: 'loading' } as const;
const NEVER: Live<never> = { read: () => LOADING, watch: () => () => undefined };
/** Asked about everybody, the account would answer another question. */
const OWN = /\b(i|my|me|mine|we|our)\b/i;
const COSTS = /\b(fees?|funding)\b/i;

/** The account's own answer, the same as the rest of the app gives. Null: it has none to these words. */
function answerOf(p: Plug, text: string): Told | null {
  if (text.length < 6 || !p.rest || !OWN.test(text)) return null;
  const told = p.rest.told(text);
  if (!told || !(told.lines.length || told.title.startsWith('No ')) || told.title === 'I can’t answer that yet') return null;
  // about one coin, an answer that doesn't name it is the sum of all of them
  const about = namedIn(p, text)[0];
  return !about || JSON.stringify([told.title, told.lines]).includes(about.symbol) ? told : null;
}

/** "Am I safe?": the same answer as on Home, in the same words. It comes when somebody asks, so that the desk opens without it. */
function Safe({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    [home, setHome] = useState<{ toldOf: typeof toldOf } | 'missing' | null>(null);
  for (const feed of [p.positions, p.orders, p.dangers, p.holdings]) useFeed<unknown>(feed);
  useEffect(() => {
    let here = true;
    import('../glass/stage-told.ts').then(
      (part) => here && setHome(part),
      () => here && setHome('missing'),
    );
    return () => void (here = false);
  }, []);
  if (!home) return <div className="pending">Searching…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  if (!told) return <NoMatches asked={asked} clear={clear} />;
  return (
    <div className="inkAnswer" role="status">
      <b>{told.title}</b>
      {told.lines.map((line, i) => (
        <Pair key={i} name={line.words}>
          {line.text}
        </Pair>
      ))}
      {told.topic?.text.map((words) => (
        <span key={words}>{words}</span>
      ))}
      {told.foot ? <small>{told.foot}</small> : null}
    </div>
  );
}

function NoMatches({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug();
  return (
    <div className="pending">
      <button onClick={clear}>
        {questionsOn(p) && soundsLikeQuestion(asked) ? 'I don’t understand that question' : 'No matches'} · Clear search
      </button>
    </div>
  );
}

export function Answer({ text, clear }: { text: string; clear: () => void }) {
  const p = usePlug(),
    asked = text.trim();
  // what was paid is read from these, and only while somebody watches them
  useFeed<unknown>(p.rest?.paid ?? NEVER);
  useFeed(p.events);
  const short = paidThen(p, asked),
    told = short ? short.told : answerOf(p, asked);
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
  const costs = val(p.who.read())?.as === 'person' && COSTS.test(asked) && OWN.test(asked) && !namedIn(p, asked).length,
    none = short && !short.told ? short : costs ? notPaid(p, asked) : null;
  if (none)
    return (
      <div className="inkAnswer" role="status">
        <b>{none.title}</b>
        {none.words.map((words) => (
          <small key={words}>{words}</small>
        ))}
      </div>
    );
  return asksSafe(asked) ? <Safe asked={asked} clear={clear} /> : <NoMatches asked={asked} clear={clear} />;
}
