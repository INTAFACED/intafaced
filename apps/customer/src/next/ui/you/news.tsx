/**
 * What happened while they were away: every notice, newest first, day by day. A notice counts as read once it stood in sight for two seconds: one that
 * is filtered out, or further down, stays new. It keeps its mark for this visit, so that nobody loses what was new by looking.
 */
import { memo, useContext, useEffect, useRef, useState, type JSX, type RefObject } from 'react';
import type { Visit } from '../../base/house.ts';
import { COPY_PART } from '../../places.ts';
import type { Message } from '../../plug/markets.ts';
import type { Plug, Position } from '../../plug.ts';
import { Face, HouseIs, day, hour, useKnown, usePlug } from '../columns/kit.tsx';
import { many } from '../columns/figure.ts';
import { noticeWords } from '../columns/made.ts';
import { Why } from '../columns/state.tsx';
import { baseOf, coinOf, known, type Page } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { Mark, Press, type MarkOf } from './bits.tsx';

const READ_MS = 2000,
  LOOK_MS = 500;
/** With fewer there is nothing further back. */
const PAGE = 20;
type Kind = 'all' | 'trades' | 'money' | 'account';
const KINDS: readonly (readonly [Kind, string])[] = [
    ['all', 'All'],
    ['trades', 'Trades'],
    ['money', 'Money'],
    ['account', 'Account'],
  ],
  IN: Readonly<Record<Exclude<Kind, 'all'>, ReadonlySet<Message['about']>>> = {
    trades: new Set(['order', 'alert']),
    money: new Set(['money']),
    account: new Set(['security', 'support']),
  };
const OF: Readonly<Record<Message['about'], MarkOf>> = {
  order: 'check',
  alert: 'clock',
  money: 'wallet',
  security: 'lock',
  support: 'mail',
  news: 'what',
};
const dayOf = (at: number): string => {
  const that = new Date(at).toDateString(),
    now = new Date();
  if (that === now.toDateString()) return 'Today';
  now.setDate(now.getDate() - 1);
  return that === now.toDateString() ? 'Yesterday' : day(at);
};
/** Where a notice leads, when it is about something that has a page. */
function pageOf(plug: Plug, m: Message): Page | null {
  if (m.letter) return { k: 'account', act: { do: 'letter', id: m.letter } };
  if (m.market && (known(plug.daily?.asset(m.market).read()) || known(plug.markets.read())?.some((x) => x.id === m.market)))
    return coinOf(plug, m.market);
  return m.about === 'money' ? { k: 'activity' } : null;
}

/** The very thing in another room that a notice is about. It goes before the page of its coin. */
function roomOf(plug: Plug, m: Message): Visit | null {
  if (m.place) return { room: 'more', part: m.place };
  if (plug.follow && m.look) return { room: 'follow', part: m.look };
  if (plug.follow && m.copy) return { room: 'follow', part: COPY_PART + m.copy };
  return plug.alone && m.idea ? { room: 'lab', part: m.idea } : null;
}

type Inbox = NonNullable<Plug['daily']>['inbox'];
/** Marks what was really seen, and each notice only once: one that the service didn't take stays new. */
function useSeen(box: RefObject<HTMLElement | null>, inbox: Inbox | undefined, unread: string): void {
  const told = useRef(new Set<string>());
  useEffect(() => {
    if (!unread || !inbox || !box.current) return;
    const since = new Map<string, number>(),
      eyes = new IntersectionObserver(
        (all) => {
          for (const { target, isIntersecting } of all) {
            const id = target.getAttribute('data-new')!;
            if (isIntersecting) since.set(id, Date.now());
            else since.delete(id);
          }
        },
        { threshold: 0.6 },
      );
    for (const one of box.current.querySelectorAll('[data-new]')) eyes.observe(one);
    const look = setInterval(() => {
      const now = Date.now();
      // In another tab, or under a sheet that lies over it, nobody reads it.
      if (document.visibilityState !== 'visible' || box.current?.closest('[inert],[data-shut]')) {
        for (const id of since.keys()) since.set(id, now);
        return;
      }
      const seen = [...since].filter(([id, at]) => now - at >= READ_MS && !told.current.has(id)).map(([id]) => id);
      if (!seen.length) return;
      for (const id of seen) told.current.add(id);
      void inbox.mark(seen);
    }, LOOK_MS);
    return () => {
      eyes.disconnect();
      clearInterval(look);
    };
  }, [box, inbox, unread]);
}

/** `most`: only the first few, for a page that has more to say. */
export function News({ most, open }: { most?: number; open(page: Page): void }): JSX.Element {
  const plug = usePlug(),
    { leave } = useContext(HouseIs),
    inbox = plug.daily?.inbox,
    box = useKnown(inbox),
    [kind, pick] = useState<Kind>('all'),
    [more, setMore] = useState<'?' | 'busy' | 'none'>('?'),
    [, wiped] = useState(0),
    fresh = useRef(new Set<string>()),
    page = useRef<HTMLDivElement>(null);
  for (const m of box?.list ?? []) if (!m.read) fresh.current.add(m.id);
  const whole = most === undefined,
    list = (box?.list ?? []).filter((m) => kind === 'all' || IN[kind].has(m.about)).slice(0, most);
  useSeen(
    page,
    whole ? inbox : undefined,
    list
      .filter((m) => !m.read)
      .map((m) => m.id)
      .join(' '),
  );
  // Read only where a close stands here: what its whole trade made is in the exchange's record of the order.
  const closes = list.some((m) => m.closes),
    records = useKnown(closes ? plug.records : undefined),
    positions = useKnown(closes ? plug.positions : undefined);
  if (!inbox || !box) return <Why what="What happened" of={[inbox]} />;
  const readAll = (): void => {
    void inbox.mark('all').then((a) => {
      if (!('done' in a)) return;
      fresh.current.clear();
      wiped((n) => n + 1);
    });
  };
  let last = '';
  // What is open now is said once, by the newest notice of that market.
  const said = new Set<string>(),
    standsNow = (m: Message): Position | null => {
      if (m.about !== 'order' || !m.market || said.has(m.market)) return null;
      said.add(m.market);
      return positions?.find((p) => p.market === m.market) ?? null;
    };
  return (
    <div className="y-news" ref={page}>
      {whole ? <Lens<Kind> label="What to show" of={KINDS} on={kind} set={pick} /> : null}
      <div className={whole ? 'list' : ''}>
        {list.map((m) => {
          const d = dayOf(m.at),
            head = whole && d !== last ? d : null,
            top = !last;
          last = d;
          return (
            <div key={m.id} data-new={m.read ? undefined : m.id}>
              {head ? (
                <div className="y-day">
                  <h3>{head}</h3>
                  {top && box.unread > 0 ? (
                    <button type="button" onClick={readAll}>
                      Mark all {box.unread} read
                    </button>
                  ) : null}
                </div>
              ) : null}
              <One
                m={m}
                words={noticeWords(m, records, standsNow(m))}
                fresh={fresh.current.has(m.id)}
                page={pageOf(plug, m)}
                base={m.market ? baseOf(plug, m.market) : null}
                open={open}
                to={leave ? roomOf(plug, m) : null}
                leave={leave}
              />
            </div>
          );
        })}
        {!list.length ? (
          <p className="y-say">
            {kind === 'all' ? 'No activity yet. Fills and deposits show here.' : 'No matches in the history loaded so far.'}
          </p>
        ) : null}
        {whole && box.list.length >= PAGE && more !== 'none' ? (
          <Press
            quiet
            off={more === 'busy'}
            press={() => {
              setMore('busy');
              void inbox.older().then(
                (is) => setMore(is ? '?' : 'none'),
                () => setMore('?'),
              );
            }}
          >
            {more === 'busy' ? 'Reading…' : 'Load earlier'}
          </Press>
        ) : null}
      </div>
    </div>
  );
}
const One = memo(function One({
  m,
  words,
  fresh,
  page,
  base,
  open,
  to,
  leave,
}: {
  m: Message;
  words: string;
  fresh: boolean;
  page: Page | null;
  /** The coin it is about. */ base: string | null;
  open(page: Page): void;
  /** The answer about a trader, the idea at work, or the card, that it tells of. */ to: Visit | null;
  leave: ((to: Visit) => void) | undefined;
}): JSX.Element {
  const inside = (
    <>
      <span className="y-face">
        {base ? <Face of={base} /> : <Mark of={m.about === 'order' && m.weight !== 'calm' ? 'alarm' : OF[m.about]} />}
        <i
          className={`y-dot${fresh ? ' on' : ''}${m.weight === 'urgent' ? ' urgent' : ''}`}
          role={fresh ? 'img' : undefined}
          aria-label={fresh ? 'New' : undefined}
        />
      </span>
      <span>
        <b>{m.title}</b>
        {/* A minus stays with its amount at the end of a line. */}
        <small>{words.replace(/−(?=[$\d])/g, '−\u2060')}</small>
      </span>
      <time dateTime={new Date(m.at).toISOString()}>{hour(m.at)}</time>
    </>
  );
  return (
    <>
      {page || to ? (
        <button type="button" className="y-one" onClick={() => (to ? leave?.(to) : page && open(page))}>
          {inside}
        </button>
      ) : (
        <div className="y-one">{inside}</div>
      )}
      {m.fills && m.fills.length > 1 ? <Fills of={m.fills} coin={base} /> : null}
    </>
  );
});
/** How one order filled, behind a press: each fill, and what was left of the trade after it. */
function Fills({ of, coin }: { of: NonNullable<Message['fills']>; coin: string | null }): JSX.Element {
  const [on, set] = useState(false),
    unit = coin ? ` ${coin}` : '';
  return (
    <div className="y-fills">
      <button type="button" aria-expanded={on} onClick={() => set(!on)}>
        {on ? 'Hide the' : 'Show the'} {of.length} fills
      </button>
      {on ? (
        <ol>
          {of.map((f) => (
            <li key={f.id}>
              <time dateTime={new Date(f.at).toISOString()}>{new Date(f.at).toTimeString().slice(0, 8)}</time>
              <span>
                {many(f.size, 8)}
                {unit} at {many(f.price, 10)}
              </span>
              {f.left === null ? null : (
                <small>{/[1-9]/.test(f.left) ? `${many(f.left, 8)}${unit} left after this fill` : 'Nothing left after this fill'}</small>
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
