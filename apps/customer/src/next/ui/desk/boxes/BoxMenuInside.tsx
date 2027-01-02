/** What the menus of a box hold. They open on a press, so this comes once the desk stands (`BoxMenu.tsx`). */
import { useState } from 'react';
import { keys } from '../../../base/keys';
import type { MarketId } from '../../../plug';
import { base, Icon, useShell } from '../core';
import { LINKS, Ring } from './BoxMenu';
import { marketOf, partOf, parts, useBench, useDesk } from './Boxes';
import type { Link } from './desks';
import { MarketRow, useFound } from './found';
import { sends } from './kinds';
import type { Id } from './layout';
import { boxOf, withWindows } from './store';

function MarketPick({ id, close }: { id: Id; close: () => void }) {
  const shell = useShell(),
    { store } = useBench(),
    now = useDesk(),
    [text, type] = useState('');
  const list = useFound(text, 8) ?? [],
    b = boxOf(now, id);
  if (!b) return null;
  const take = (m: MarketId) => {
    store.onCharts.market(id, b.link === 1 ? shell.market : marketOf(b, now, shell.market), m);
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
          <MarketRow key={m.id} m={m} choose={() => take(m.id)} />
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
/** What stands in both menus of a box: `Mark`'s market and group, or all that the box can do. */
export function Inside({
  id,
  name,
  close,
  list,
}: {
  id: Id;
  name?: string;
  close: () => void;
  /** Only where a press on a name goes, and the market. */ list?: boolean;
}) {
  if (name !== undefined) return <Menu id={id} name={name} close={close} />;
  return (
    <>
      {list && <small className="popName">Sends a market to</small>}
      <LinkRow id={id} />
      <MarketPick id={id} close={close} />
    </>
  );
}
