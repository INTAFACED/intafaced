/** What the search says where no row fits the words: a question about the person's own account gets its answer, everything else "No matches". */
import {
  createContext,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
  type Ref,
} from 'react';
import { asksAhead, asksLeverage, asksMarkets, asksToLeave, asksWhatLeaves } from '../../base/command/question-words.ts';
import { asksTradeCost, inOurWords } from '../../base/command/our-words.ts';
import { lostThing } from '../../base/command/room-names.ts';
import { questionsOn } from '../../base/command/suggestion.ts';
import { soundsLikeQuestion } from '../../base/command/shared-words.ts';
import type { Change, Live, Plug } from '../../plug';
import type { Away } from '../../plug/markets';
import type { Told } from '../../plug/rest';
import { borrowedNow } from '../../base/borrowed.ts';
import { dollars } from '../../base/dollars.ts';
import { ENTER, keys } from '../../base/keys.ts';
import { still } from '../../base/known.ts';
import { notHere, notPaid, paidThen } from '../../base/paid-then.ts';
import { LAST_TRADE, asksMissed, asksNext, asksSafe, dealNamed, lastNamed, namedIn, tradesNamed } from '../glass/stage-ask.ts';
import { useAge } from '../../base/prices.ts';
import { useAll } from '../../base/use-live.ts';
import type { BOOKED, toldOf } from '../glass/stage-told.ts';
import { useMissed } from './after/Away';
import { cash, Pair, tone, useFeed, usePlug, useShell, val } from './core';

const LOADING = { is: 'loading' } as const;
/** Nobody adds up what was booked here, so there is nothing to wait for. */
const NONE: Live<null> = still({ is: 'known', value: null, at: 0 });
const NEVER: Live<never> = { read: () => LOADING, watch: () => () => undefined };
/** Asked about everybody, the account would answer another question. */
const OWN = /\b(i|my|me|mine|we|our)\b/i;
/** Which of the days, weeks or months brought most or cost most. */
const BEST = /\b(?:best|worst|biggest|greatest) (?:(?:losing|winning|red|green) )?(day|week|month)\b/i;
const COSTS = /\b(fees?|funding)\b/i;
/** What Home answers about one coin without telling what it made so far: what it will do, and what can be lost on it. */
const COMING = /\b(will|gonna|going to|(can|could|might|would) (i|my [\w-]+( \w+)?) (still |\w+ly )?lose)\b/i;

/** The account's own answer, the same as the rest of the app gives. Null: it has none to these words. */
function answerOf(p: Plug, text: string): Told | null {
  if (text.length < 6 || !p.rest || !OWN.test(text)) return null;
  const told = p.rest.told(text);
  if (!told || !(told.lines.length || told.title.startsWith('No ')) || told.title === 'I can’t answer that yet') return null;
  // about one coin, an answer that doesn't name it is the sum of all of them, and one that says it is that sum is too
  const about = namedIn(p, text)[0];
  return !about || (!told.everyCoin && JSON.stringify([told.title, told.lines]).includes(about.symbol)) ? told : null;
}

/** The account's answer would be the sum of every coin, and the words name one: how that one went is Home's to say. */
const asksOneCoin = (p: Plug, text: string): boolean =>
  OWN.test(text) && namedIn(p, text).length > 0 && p.rest?.told(text)?.everyCoin === true;

type Home = { toldOf: typeof toldOf; BOOKED: typeof BOOKED } | 'missing' | null;
/** Home's own answers. They come when somebody asks, so that the desk opens without them. */
function useHome(): Home {
  const [home, setHome] = useState<Home>(null);
  useEffect(() => {
    let here = true;
    import('../glass/stage-told.ts').then(
      (part) => here && setHome(part),
      () => here && setHome('missing'),
    );
    return () => void (here = false);
  }, []);
  return home;
}

function Said({ told, children }: { told: NonNullable<ReturnType<typeof toldOf>>; children?: ReactNode }) {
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
      {children}
      {told.foot ? <small>{told.foot}</small> : null}
    </div>
  );
}

/** "Am I safe?", "What is my leverage?", "How much will I earn this week?": the same answer as on Home, in the same words. */
function Safe({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    home = useHome();
  for (const feed of [
    p.positions,
    p.orders,
    p.dangers,
    p.holdings,
    p.safeMoney?.status ?? NEVER,
    asksLeverage(asked) ? p.account : NEVER,
    p.holds ?? NEVER,
    p.money?.moves ?? NEVER,
  ])
    useFeed<unknown>(feed);
  // A price in it says of when it is once nothing arrives any more.
  useAge(p.quotes);
  if (!home) return <div className="pending">Searching…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  return told ? <Said told={told} /> : <NoMatches asked={asked} clear={clear} />;
}

/** "Why is ETH down?", "How is the market today?": what Home answers to a question that nothing here on the desk does. */
function FromHome({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    // What everybody pays is no figure of this account's.
    asks = soundsLikeQuestion(asked) && !COSTS.test(asked);
  // Of an account somebody only looks at, Home's answer would be about their own.
  return asks && (!OWN.test(asked) || (val(p.who.read())?.as === 'person' && !borrowedNow(p))) ? (
    <Borrows asked={asked} clear={clear} />
  ) : (
    <NoMatches asked={asked} clear={clear} />
  );
}
function Borrows({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    home = useHome();
  for (const feed of [
    p.positions,
    p.orders,
    p.holdings,
    p.markets,
    p.daily?.board ?? NEVER,
    p.daily?.assets ?? NEVER,
    p.money?.trades ?? NEVER,
  ])
    useFeed<unknown>(feed);
  // What was booked is read only while somebody asks for it. Without these "the last 30 days" and "my best week" had no answer on a fresh desk (#22412).
  const best = BEST.exec(asked),
    by = best?.[1]?.toLowerCase();
  useFeed<unknown>(((best || OWN.test(asked)) && p.money?.days?.('ALL')) || NEVER);
  useFeed<unknown>(((by === 'week' || by === 'month') && p.money?.days?.('ALL', by)) || NEVER);
  useAge(p.quotes);
  if (!home) return <div className="pending">Searching…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  return told ? <Said told={told} /> : <NoMatches asked={asked} clear={clear} />;
}

/** "What does a trade cost?": Home's own list. What it is told from comes a moment after the question, and draws it again. */
function Costs({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    home = useHome();
  for (const feed of [p.previewChanges ?? NEVER, p.daily?.asset('BTC') ?? NEVER, p.money?.ways ?? NEVER]) useFeed<unknown>(feed);
  if (!home) return <div className="pending">Searching…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  return told ? <Said told={told} /> : <NoMatches asked={asked} clear={clear} />;
}

/** "What comes next?": Home's own list. The page with all of it is Home's too, so it leads there. */
function Next({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    { go, connected } = useShell(),
    home = useHome();
  for (const feed of [
    p.positions,
    p.orders,
    p.dangers,
    p.quotes,
    p.markets,
    p.owned ?? NEVER,
    p.daily?.alerts ?? NEVER,
    p.money?.moves ?? NEVER,
    p.money?.gaps ?? NEVER,
  ])
    useFeed<unknown>(feed);
  if (!home) return <div className="pending">Searching…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  if (!told) return <NoMatches asked={asked} clear={clear} />;
  return (
    <Said told={told}>
      {connected && told.page && (
        <button type="button" className="minor" onClick={() => go('activity', undefined, 'next')}>
          {told.page[0]}
        </button>
      )}
    </Said>
  );
}

/** "How did my last SOL trade go?", "How did my SOL trades go?", "When did I buy SOL?": Home's own answer, and the page it names. */
function MyTrades({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    { go, connected } = useShell(),
    home = useHome(),
    deal = dealNamed(p, asked),
    all = !deal && !lastNamed(p, asked) && namedIn(p, asked).length > 0;
  useAll(deal?.lists ?? [], deal?.key ?? '');
  for (const feed of [p.money?.trades ?? p.trades ?? NEVER, p.money?.untold ?? NEVER, p.money?.cut ?? NEVER, p.positions, p.markets])
    useFeed<unknown>(feed);
  // All of them in one coin are added up from what was booked day by day, and nobody reads that before it is asked for.
  for (const feed of [p.money?.days?.('ALL'), p.holdings, p.money?.gaps]) useFeed<unknown>((all && feed) || NEVER);
  if (!home) return <div className="pending">Searching…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  if (!told) return <NoMatches asked={asked} clear={clear} />;
  const [name, page] = told.page ?? [];
  return (
    <Said told={told}>
      {connected && page && (
        <button
          type="button"
          className="minor"
          onClick={() =>
            page.k === 'coin' ? go('coin', undefined, page.id) : go('activity', undefined, page.k === 'next' ? 'next' : undefined)
          }
        >
          {name}
        </button>
      )}
    </Said>
  );
}

/** The account's own answer, as it stands. */
function Mine({ told }: { told: Told }) {
  // What can leave and what is held say where money lies. Nobody made it, so it has no plus and no colour.
  const lies = told.about.kind === 'move';
  return (
    <div className="inkAnswer" role="status">
      <b>{dollars(told.title)}</b>
      {told.lines.map((line, i) => (
        <Pair key={i} name={dollars(line.words)}>
          {line.amount === undefined ? (
            dollars(line.text ?? '')
          ) : lies ? (
            cash(line.amount)
          ) : (
            <span className={tone(line.amount)}>{cash(line.amount, true)}</span>
          )}
        </Pair>
      ))}
      <small>{told.ended?.counts ?? told.before ?? 'From your own account, as it is now.'}</small>
    </div>
  );
}

/** "How was my week?": what was booked in that time, Home's own sum. Where Home has none to these words, the trades that ended are told as such. */
function Week({ asked, told, when }: { asked: string; told: Told; when: string }) {
  const p = usePlug(),
    { go, connected } = useShell(),
    home = useHome(),
    booked = useFeed<unknown>(p.money?.days?.('ALL') ?? NONE);
  if (!home || booked.is === 'loading') return <div className="pending">Reading your account…</div>;
  const whole = home === 'missing' ? null : home.toldOf(p, asked);
  // Home says that what was booked can't be read. Another sum here would be a second answer to the same words.
  if (booked.is === 'unknown' && whole) return <Said told={whole} />;
  // Home says "in 3 days" for the last three. Its "this week" is no answer about the last seven days.
  const same = whole?.title.includes(when) || whole?.title.includes(when.replace('in the last ', 'in '));
  if (home === 'missing' || whole?.foot !== home.BOOKED || !same) return <Mine told={told} />;
  return (
    <Said told={whole}>
      {connected && (
        <button type="button" className="minor" onClick={() => go('activity')}>
          Open Activity
        </button>
      )}
    </Said>
  );
}

/** "Why can’t I withdraw?", "How much can I withdraw?" while nobody can say what may leave. */
function Unread({ of }: { of: Live<unknown> }) {
  const now = useFeed(of);
  return (
    <div className="inkAnswer" role="status">
      <b>{now.is === 'loading' ? 'Reading your account…' : 'What can leave now can’t be read'}</b>
      {now.is === 'loading' ? null : <small>We keep checking.</small>}
    </div>
  );
}

const DAY = 86_400_000;
/** "What happened while I was away?": Home's sum in Home's words, and under it what the desk's own line tells: what closed, filled or was refused. */
function Missed({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    home = useHome(),
    [now] = useState(Date.now),
    left = val(useFeed<Away | null>(p.daily?.away ?? NEVER))?.since ?? null,
    sum = useFeed<Change>(useMemo(() => (left === null ? p.change('1D', 'everything') : p.changeSince?.(left)) ?? NEVER, [p, left]));
  useFeed<unknown>(p.account);
  useFeed<unknown>(p.holdings);
  useFeed<unknown>(p.daily?.assets ?? NEVER);
  const happened = useMissed(left ?? now - DAY, now).filter((x) => x.id !== 'move' && x.id !== 'funding');
  if (!home || sum.is === 'loading') return <div className="pending">Reading your account…</div>;
  const told = home === 'missing' ? null : home.toldOf(p, asked);
  if (!told && sum.is === 'unknown')
    return (
      <div className="inkAnswer" role="status">
        <b>I can’t tell right now</b>
        <small>{sum.why}</small>
      </div>
    );
  if (!told) return <NoMatches asked={asked} clear={clear} />;
  return (
    <Said told={told}>
      {told.page?.[1].k === 'away' && happened.length > 0 && (
        <>
          <small>
            {left === null ? 'In these 24 hours' : 'In the meantime'}
            {/* a trade can have made more than the account did since then, or less: it began before */}
            {happened.some((x) => x.trade) && ', each trade since it opened'}
          </small>
          {happened.slice(0, SHOWN).map((x) => (
            <Pair key={x.id} name={x.words}>
              {x.figure && <span className={tone(x.figure.sign)}>{x.figure.text}</span>}
            </Pair>
          ))}
          {happened.length > SHOWN && <small>{happened.length - SHOWN} more in History</small>}
        </>
      )}
    </Said>
  );
}
const SHOWN = 5;

/** The two keys of an answer whose rows are buttons: Enter takes the first one, with Ctrl or ⌘ the second. */
export interface Takes {
  take(second: boolean): void;
}
/** Two of them and a word that sets one against the other. What else the sentence means, Home's own rule decides. */
const COMPARES = /\b(vs|versus|or|and|against|compare\w*|than)\b/i;
const comparesTwo = (p: Plug, text: string): boolean => COMPARES.test(text) && !OWN.test(text) && namedIn(p, text).length === 2;

/** "Compare btc eth", "Which did better, btc or eth?": Home's own comparison, and either of the two opens here on the desk. */
function Compare({ asked, clear, takes }: { asked: string; clear: () => void; takes?: Ref<Takes> | undefined }) {
  const p = usePlug(),
    { market, go, choose } = useShell(),
    home = useHome(),
    two = namedIn(p, asked),
    board = useFeed<unknown>(p.daily?.board ?? NONE);
  const kinds = val(useFeed(p.markets));
  for (const feed of [p.quotes, p.daily?.assets ?? NEVER]) useFeed<unknown>(feed);
  useAge(p.quotes);
  const told = home && home !== 'missing' ? home.toldOf(p, asked) : null,
    /** As they stood first: a price that turns the answer round never changes what Enter opens. */
    [first, hold] = useState<string | null>(null),
    lead = told?.page?.[1];
  if (first === null && told?.also && lead?.k === 'coin' && board.is !== 'loading') hold(lead.id);
  const order = first !== null && two[1]?.id === first ? [two[1], two[0]!] : two,
    ready = !!told?.also && board.is !== 'loading',
    open = (at: number): void => {
      const to = order[at];
      if (!to || !ready) return;
      if (choose) choose({ words: asked, names: two.map((x) => x.symbol).join(' and ') }, to.main);
      else go('desk', to.main);
    };
  useImperativeHandle(takes, () => ({ take: (second) => open(second ? 1 : 0) }));
  if (!home || (home !== 'missing' && board.is === 'loading')) return <div className="pending">Searching…</div>;
  if (!told?.also) return <NoMatches asked={asked} clear={clear} />;
  return (
    <Said told={told}>
      <span className="inkBoth">
        {order.map((x, i) => (
          <button type="button" key={x.id} className="minor" onClick={() => open(i)}>
            Open {x.symbol}
            {x.main === market ? ' again' : ''} <kbd>{i ? keys('mod+enter') : ENTER}</kbd>
          </button>
        ))}
      </span>
      <small>
        {order.every((x) => kinds?.find((m) => m.id === x.main)?.kind === 'perp')
          ? 'Each opens its futures market on this desk. Nothing is ordered.'
          : 'Each opens its market on this desk. Nothing is ordered.'}
      </small>
    </Said>
  );
}

/** Puts what stands nearest in the place of an answer there isn't. Null: something stands there already, so a missing answer says nothing. */
export const Near = createContext<(() => void) | null>(() => undefined);
/** Results that are asked for in two words, without "my": of the person's own account there is nobody else they could be about. */
const RESULTS = /\bwin ?-?rate\b|\b(?:best|worst|biggest|largest) (?:trades?|win|wins|winners?|loss|losses|losers?|mistakes?)\b/;
function NoMatches({ asked, clear }: { asked: string; clear: () => void }) {
  const p = usePlug(),
    near = useContext(Near);
  // Before it is painted, so nobody sees the empty list first.
  useLayoutEffect(() => near?.(), [near]);
  if (!near) return null;
  return (
    <div className="pending">
      <button onClick={clear}>
        {questionsOn(p) && soundsLikeQuestion(asked) ? 'I don’t understand that question' : 'No matches'} · Clear search
      </button>
    </div>
  );
}

export function Answer({ text, clear, takes }: { text: string; clear: () => void; takes?: Ref<Takes> | undefined }) {
  const p = usePlug(),
    asked = inOurWords(text).trim(),
    gone = lostThing(text);
  // what was paid is read from these, and only while somebody watches them
  useFeed<unknown>(p.rest?.paid ?? NEVER);
  useFeed(p.events);
  // an answer about a stop or a liquidation that stays open hears at once that these can't be read any more
  useFeed<unknown>(p.positions);
  useFeed<unknown>(p.orders);
  // and so does one about what may leave, or about a trade that is open or has ended
  const leaves = asksToLeave(asked);
  for (const feed of [p.money?.mayLeave, p.money?.places, p.account]) useFeed<unknown>((leaves && feed) || NEVER);
  useFeed<unknown>(p.trades ?? NEVER);
  // and what it is answered with comes after the page
  useFeed<unknown>(p.rest?.answers ?? NEVER);
  // "Lost my debit card" is about the card, and no question about money that was lost.
  if (gone) return <NoMatches asked={asked} clear={clear} />;
  const short = paidThen(p, asked),
    told = short ? short.told : answerOf(p, asked);
  const late = asked.length >= 6 && OWN.test(asked) ? notHere(p) : null,
    ahead = OWN.test(asked) && asksAhead(asked) && !asksTradeCost(asked);
  // Nobody knows what is still to come, and Home says so. No sum of what was may stand there instead.
  if (ahead && !told && !late) {
    const answers = !COSTS.test(asked) && (!namedIn(p, asked).length || COMING.test(asked));
    return answers ? <Safe asked={asked} clear={clear} /> : <NoMatches asked={asked} clear={clear} />;
  }
  // One trade was asked for, and the account's own answer would be the sum of all of them in that coin.
  if (!ahead && (lastNamed(p, asked) || dealNamed(p, asked))) return <MyTrades asked={asked} clear={clear} />;
  if (asksMarkets(asked)) return <FromHome asked={asked} clear={clear} />;
  if (told) return told.ended ? <Week asked={asked} told={told} when={told.ended.when} /> : <Mine told={told} />;
  const costs = val(p.who.read())?.as === 'person' && COSTS.test(asked) && OWN.test(asked) && !namedIn(p, asked).length,
    none = short && !short.told ? short : (late ?? (costs ? notPaid(p, asked) : null));
  if (none)
    return (
      <div className="inkAnswer" role="status">
        <b>{none.title}</b>
        {none.words.map((words) => (
          <small key={words}>{words}</small>
        ))}
      </div>
    );
  if (asksTradeCost(asked)) return <Costs asked={asked} clear={clear} />;
  if (asksNext(asked)) return <Next asked={asked} clear={clear} />;
  if (val(p.who.read())?.as === 'person' && !borrowedNow(p) && RESULTS.test(asked.toLowerCase()))
    return <MyTrades asked={asked} clear={clear} />;
  if (LAST_TRADE.test(asked.toLowerCase().replace(/[?!.\s]+$/, ''))) return <MyTrades asked={asked} clear={clear} />;
  if (tradesNamed(p, asked) || asksOneCoin(p, asked)) return <MyTrades asked={asked} clear={clear} />;
  // Of an account somebody only looks at, Home's own answer would be about another one.
  const own = val(p.who.read())?.as === 'person' && !borrowedNow(p);
  if (comparesTwo(p, asked)) return <Compare key={asked} asked={asked} clear={clear} takes={takes} />;
  if (asksSafe(asked) || (own && asksLeverage(asked))) return <Safe asked={asked} clear={clear} />;
  if (own && asksWhatLeaves(asked) && !namedIn(p, asked).length) return <Unread of={p.money?.mayLeave ?? p.account} />;
  // Of an account somebody only looks at, nobody knows when they left it.
  return asksMissed(asked) && val(p.who.read())?.as === 'person' && p.mode !== 'watching' ? (
    <Missed asked={asked} clear={clear} />
  ) : (
    <FromHome asked={asked} clear={clear} />
  );
}
