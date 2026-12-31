import { dayOf } from '../../../base/day';
import { NyMark } from '../../../base/day-words';
import { useMemo, useState } from 'react';
import type { MarketId } from '../../../plug';
import { base, Icon, pct, price, tone, useFeed, usePlug, useQuote, useShell, val } from '../core';
import { marketOf, partOf, parts, useBench, useDesk, useName } from './Boxes';
import type { Link } from './desks';
import { boxOf, withWindows } from './store';
import type { Id } from './layout';
import { Pop } from './Pop';
import { sends } from './kinds';
import { keys } from '../../../base/keys';

export const LINKS = [1, 2, 3, 4, 5, 6] as const;
/** Its number and its colour: boxes with the same one change market together. The number stands before a coin's name and is no amount of it. */
export const Ring = ({ link }: { link: Link }) => (
  <i className="ring" data-link={link} data-open>
    {link || ''}
  </i>
);

function MarketRow({ id, choose }: { id: MarketId; choose: () => void }) {
  const s = useQuote(id),
    q = val(s),
    { move, closed } = dayOf(q);
  return (
    <button type="button" className="pickRow" onClick={choose}>
      <b>{base(id)}</b>
      <span>{price(q?.mark)}</span>
      <span title={closed === null ? '24h' : undefined} className={tone(move, 'percent')}>
        {pct(move)}
        <NyMark closed={closed} />
      </span>
    </button>
  );
}
function MarketPick({ id, close }: { id: Id; close: () => void }) {
  const p = usePlug(),
    shell = useShell(),
    { store } = useBench(),
    now = useDesk(),
    [text, type] = useState('');
  const all = val(useFeed(p.markets)),
    watch = val(useFeed(p.watchlist)),
    b = boxOf(now, id);
  const list = useMemo(() => {
    const q = text.trim().toLowerCase(),
      quotes = val(p.quotes.read()),
      size = (m: MarketId) => Number(quotes?.[m]?.volume24h ?? 0);
    const open = (all ?? []).filter(
      (m) => m.open && (!q || m.base.toLowerCase().startsWith(q) || m.id.toLowerCase().includes(q) || m.name?.toLowerCase().includes(q)),
    );
    const near = (m: { id: string; base: string }) =>
      q && m.base.toLowerCase() === q ? 0 : q && m.base.toLowerCase().startsWith(q) ? 1 : !q && watch?.includes(m.id) ? 1 : 2;
    return open.sort((a, c) => near(a) - near(c) || size(c.id) - size(a.id)).slice(0, 8);
  }, [all, watch, text, p]);
  if (!b) return null;
  const take = (m: MarketId) => {
    if (b.link === 1) shell.go('desk', m);
    else store.market(id, m);
    close();
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (list[0]) take(list[0].id);
      }}
    >
      <div className="field">
        <input
          data-start
          aria-label="Find market"
          placeholder="Market"
          value={text}
          onChange={(e) => type(e.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div className="pickList">
        {list.map((m) => (
          <MarketRow key={m.id} id={m.id} choose={() => take(m.id)} />
        ))}
        {!list.length && <small>No matching market.</small>}
      </div>
    </form>
  );
}
function LinkRow({ id }: { id: Id }) {
  const { store } = useBench(),
    now = useDesk(),
    shell = useShell(),
    market = store.order ?? shell.market,
    b = boxOf(now, id);
  if (!b) return null;
  const shows = marketOf(b, now, market),
    list = sends(b.kind),
    of = (l: Link) => {
      const on = l === 1 ? market : now.desks.links[l];
      return on && (l === 1 || b.link === l || store.joined(l, id)) ? base(on) : 'New group';
    };
  return (
    <div className="linkRow" role="group" aria-label={list ? 'Sends a market to' : 'Changes market together with'}>
      {LINKS.map((l) => (
        <button
          key={l}
          aria-pressed={b.link === l}
          title={l === 1 ? 'With the order · ' + of(1) : of(l)}
          aria-label={'Group ' + l + ', ' + (l === 1 ? 'with the order' : of(l))}
          onClick={() => store.link(id, l, shows)}
        >
          <Ring link={l} />
        </button>
      ))}
      {(!list || b.kind === 'relative' || b.link === 0) && (
        <button aria-pressed={b.link === 0} onClick={() => store.link(id, 0, shows)} className="alone">
          Alone
        </button>
      )}
    </div>
  );
}
/** What this box is linked to, and its market; on a list, where a press on a name goes. `marks` in `kinds.ts` says when it is shown. */
export function Mark({ id, outside }: { id: Id; outside: boolean }) {
  const now = useDesk(),
    { market } = useShell(),
    b = boxOf(now, id);
  if (!b) return null;
  const name = base(marketOf(b, now, market)),
    list = sends(b.kind),
    goes = !b.link ? 'Sends a market nowhere' : `Sends a market to ${b.link === 1 ? 'the order' : 'group ' + b.link}, ${name}`;
  return (
    <Pop
      kind="pick"
      label={list ? goes + '. Change market or group' : name + ', change market or group'}
      data-pick={id}
      className={list ? 'boxMark sends' : 'boxMark'}
      face={
        <>
          {list && b.link > 0 && <Icon name="arrow" size={10} />}
          <Ring link={b.link} />
          <b>{list && !b.link ? 'Alone' : list && outside && b.link === 1 ? 'Order · ' + name : name}</b>
        </>
      }
      onPointerEnter={(e) => {
        const l = String(b.link);
        if (b.link)
          for (const el of e.currentTarget.ownerDocument.querySelectorAll<HTMLElement>('.ring[data-link="' + l + '"]'))
            el.closest<HTMLElement>('.box')?.setAttribute('data-kin', l);
      }}
      onPointerLeave={(e) => {
        for (const el of e.currentTarget.ownerDocument.querySelectorAll('[data-kin]')) el.removeAttribute('data-kin');
      }}
    >
      {(close) => (
        <>
          {list && <small className="popName">Sends a market to</small>}
          <LinkRow id={id} />
          <MarketPick id={id} close={close} />
        </>
      )}
    </Pop>
  );
}
export function BoxMenu({ id }: { id: Id }) {
  const name = useName(id);
  return (
    <Pop
      kind="boxMenu"
      label={name + ' box'}
      data-menu={id}
      className="tool boxMore"
      face={
        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
          <circle cx="5" cy="12" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="19" cy="12" r="1.9" />
        </svg>
      }
    >
      {(close) => <Menu id={id} name={name} close={close} />}
    </Pop>
  );
}
function Menu({ id, name, close }: { id: Id; name: string; close: () => void }) {
  const bench = useBench(),
    { store } = bench,
    now = useDesk(),
    b = boxOf(now, id),
    part = partOf(b?.kind ?? ''),
    bar = b?.kind === 'strip';
  const [picking, pick] = useState(false);
  if (!b) return null;
  const act = (run: () => void) => () => {
    close();
    run();
  };
  return (
    <>
      {part?.market && (
        <>
          <small className="popName">Linked to</small>
          <LinkRow id={id} />
          {picking ? (
            <MarketPick id={id} close={close} />
          ) : (
            <button onClick={() => pick(true)}>
              <Icon name="markets" size={13} />
              Change market
            </button>
          )}
        </>
      )}
      {sends(b.kind) && (
        <>
          <small className="popName">Sends a market to</small>
          <LinkRow id={id} />
        </>
      )}
      {id[0] === '@' ? (
        <button data-start onClick={act(() => bench.windows.get(id.slice(1))?.close())}>
          <Icon name="back" size={13} />
          Back to the desk
        </button>
      ) : (
        <>
          {!bar && (
            <>
              <button data-start onClick={act(() => store.fill(id))}>
                <Icon name="expand" size={13} />
                {now.full === id ? 'Back to the desk' : 'Fill the desk'}
                <kbd>{keys('alt enter')}</kbd>
              </button>
              <button
                onClick={act(() => {
                  store.add(b.kind, { ...b }, undefined, id);
                })}
              >
                <Icon name="plus" size={13} />
                Duplicate<kbd>{keys('alt D')}</kbd>
              </button>
              <button onClick={act(() => withWindows(store, (it) => it.away(bench, id, name)))}>
                <Icon name="north" size={13} />
                Own window<kbd>{keys('alt O')}</kbd>
              </button>
            </>
          )}
          <button onClick={act(() => store.close([id], name))}>
            <Icon name="close" size={13} />
            Close<kbd>{keys('alt W')}</kbd>
          </button>
          {!bar && (
            <>
              <small className="popName">Replace panel</small>
              <div className="kindGrid">
                {parts
                  .filter((p) => p.kind !== 'strip' && p.kind !== b.kind)
                  .map((p) => (
                    <button key={p.kind} onClick={act(() => store.become(id, p.kind))}>
                      {p.name}
                    </button>
                  ))}
              </div>
            </>
          )}
        </>
      )}
    </>
  );
}
