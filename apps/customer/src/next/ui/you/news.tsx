/**
 * What happened while they were away: every notice, newest first, day by day. What stands open for two seconds counts as read, and keeps its mark
 * for this visit, so that nobody loses what was new by looking.
 */
import { memo, useContext, useEffect, useRef, useState, type JSX } from 'react';
import { usePart } from '../../base/use-live.ts';
import type { Message } from '../../plug/markets.ts';
import type { Plug } from '../../plug.ts';
import { Face, HouseIs, day, hour, useKnown, usePlug } from '../columns/kit.tsx';
import { Why } from '../columns/state.tsx';
import { baseOf, coinOf, known, type Page } from '../columns/trail.ts';
import { Lens } from '../glass/parts.tsx';
import { Mark, Press, type MarkOf } from './bits.tsx';

const READ_MS = 2000;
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
    account: new Set(['security']),
  };
const OF: Readonly<Record<Message['about'], MarkOf>> = { order: 'check', alert: 'clock', money: 'wallet', security: 'lock', news: 'what' };
const dayOf = (at: number): string => {
  const that = new Date(at).toDateString(),
    now = new Date();
  if (that === now.toDateString()) return 'Today';
  now.setDate(now.getDate() - 1);
  return that === now.toDateString() ? 'Yesterday' : day(at);
};
/** Where a notice leads, when it is about something that has a page. */
function pageOf(plug: Plug, m: Message): Page | null {
  if (m.market && (known(plug.daily?.asset(m.market).read()) || known(plug.markets.read())?.some((x) => x.id === m.market)))
    return coinOf(plug, m.market);
  return m.about === 'money' ? { k: 'activity' } : null;
}

/** `most`: only the first few, for a page that has more to say. */
export function News({ most, open }: { most?: number; open(page: Page): void }): JSX.Element {
  const plug = usePlug(),
    inbox = plug.daily?.inbox,
    box = useKnown(inbox),
    [kind, pick] = useState<Kind>('all'),
    [more, setMore] = useState<'?' | 'busy' | 'none'>('?'),
    fresh = useRef(new Set<string>());
  for (const m of box?.list ?? []) if (!m.read) fresh.current.add(m.id);
  const unread = !!box && (box.unread > 0 || box.list.some((m) => !m.read)),
    whole = most === undefined;
  useEffect(() => {
    if (!unread || !inbox || !whole) return;
    const t = setTimeout(() => {
      if (document.visibilityState === 'visible') void inbox.mark('all');
    }, READ_MS);
    return () => clearTimeout(t);
  }, [unread, inbox, whole]);
  if (!inbox || !box) return <Why what="What happened" of={[inbox]} />;
  const list = box.list.filter((m) => kind === 'all' || IN[kind].has(m.about)).slice(0, most);
  let last = '';
  return (
    <div className="y-news">
      {whole ? <Lens<Kind> label="What to show" of={KINDS} on={kind} set={pick} /> : null}
      <div className={whole ? 'list' : ''}>
        {list.map((m) => {
          const d = dayOf(m.at),
            head = whole && d !== last ? d : null;
          last = d;
          return (
            <div key={m.id}>
              {head ? <h3>{head}</h3> : null}
              <One
                m={m}
                fresh={fresh.current.has(m.id)}
                page={pageOf(plug, m)}
                base={m.market ? baseOf(plug, m.market) : null}
                open={open}
              />
            </div>
          );
        })}
        {!list.length ? (
          <p className="y-say">
            {kind === 'all'
              ? 'Nothing has happened yet. Every order that fills and every dollar that arrives is told here.'
              : 'Nothing of that kind in what was read so far.'}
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
            {more === 'busy' ? 'Reading…' : 'Look further back'}
          </Press>
        ) : null}
      </div>
    </div>
  );
}
const One = memo(function One({
  m,
  fresh,
  page,
  base,
  open,
}: {
  m: Message;
  fresh: boolean;
  page: Page | null;
  /** The coin it is about. */ base: string | null;
  open(page: Page): void;
}): JSX.Element {
  const inside = (
    <>
      <span className="y-face">
        {base ? <Face of={base} /> : <Mark of={OF[m.about]} />}
        <i
          className={`y-dot${fresh ? ' on' : ''}${m.weight === 'urgent' ? ' urgent' : ''}`}
          role={fresh ? 'img' : undefined}
          aria-label={fresh ? 'New' : undefined}
        />
      </span>
      <span>
        <b>{m.title}</b>
        <small>{m.words}</small>
      </span>
      <time dateTime={new Date(m.at).toISOString()}>{hour(m.at)}</time>
    </>
  );
  return page ? (
    <button type="button" className="y-one" onClick={() => open(page)}>
      {inside}
    </button>
  ) : (
    <div className="y-one">{inside}</div>
  );
});

/** The quiet sign at the name, in every room: something is new. Urgent is said by its shape and its words too. */
export function NewMark(): JSX.Element | null {
  const { daily, person } = useContext(HouseIs).plug;
  return (
    <>
      {person ? <FrozenIn standing={person.standing} /> : null}
      {daily ? <NewIn inbox={daily.inbox} /> : null}
    </>
  );
}
/** The same sign where the name isn't in sight: on the phone it sits at Home, because that is the way to the name. */
export function NewDot(): JSX.Element | null {
  const { daily } = useContext(HouseIs).plug;
  return daily ? <NewIn inbox={daily.inbox} /> : null;
}
/** While it is frozen, every room says so: whoever wonders why nothing can be sent finds the reason at their name. */
function FrozenIn({ standing }: { standing: NonNullable<Plug['person']>['standing'] }): JSX.Element | null {
  const is = usePart(standing, (s) => s.is);
  return 'value' in is && is.value === 'frozen' ? (
    <span className="y-frozen">
      <Mark of="cold" />
      Frozen
    </span>
  ) : null;
}
function NewIn({ inbox }: { inbox: NonNullable<Plug['daily']>['inbox'] }): JSX.Element | null {
  const n = usePart(inbox, (b) => `${b.unread}|${b.list.some((m) => !m.read && m.weight === 'urgent') ? 1 : 0}`),
    [count, urgent] = ('value' in n ? n.value : '0|0').split('|');
  if (!Number(count)) return null;
  const words = `${count} new${urgent === '1' ? ', one can’t wait' : ''}`;
  return <i className={`y-new${urgent === '1' ? ' urgent' : ''}`} role="img" aria-label={words} title={words} />;
}
