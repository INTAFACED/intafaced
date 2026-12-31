// Which desk, how many charts, one more box: the three things a hand wants from above.
import { useCallback, useContext, useState } from 'react';
import { DeskSeat } from '../../../base/desk-entry';
import { base, Icon } from '../core';
import { parts, useBench, useDesk } from './Boxes';
import { asItCame, charts, COUNTS, drop, keepAs, pinned, PRESETS, rename, TOLD, touched, type Box, type SetUp } from './desks';
import { useOrderAsk, useUnasked } from './order-ask';
import { Pop } from './Pop';
import { later } from '../../columns/later.tsx';
import { keys } from '../../../base/keys';

/** The small picture of a desk with `n` charts. */
function Cells({ n }: { n: number }) {
  const cols = ({ 4: 2, 5: 2, 6: 3, 7: 3, 8: 4, 9: 3, 10: 5 } as Record<number, number>)[n] ?? Math.min(4, n),
    rows = Math.ceil(n / cols),
    first = n % cols || cols;
  return (
    <svg width="30" height="20" viewBox="0 0 30 20" aria-hidden>
      {Array.from({ length: n }, (_, i) => {
        const r = i < first ? 0 : 1 + Math.floor((i - first) / cols),
          inRow = r ? cols : first,
          at = r ? (i - first) % cols : i,
          w = (30 - (inRow - 1) * 1.5) / inRow,
          h = (20 - (rows - 1) * 1.5) / rows;
        return <rect key={i} x={at * (w + 1.5)} y={r * (h + 1.5)} width={w} height={h} rx="1" fill="currentColor" opacity=".42" />;
      })}
    </svg>
  );
}
export function useCharts() {
  const { store } = useBench();
  // Search uses this action to build the desk commands. Typing leaves those commands unchanged.
  return useCallback(
    (n: number) => {
      const d = store.read().desk,
        step = d.boxes[charts(d)[0] ?? '']?.chosen as object | undefined;
      // Which market a new one shows, the desk finds (`filled`): what is open first, then the most traded.
      store.count(n, (): Box => ({ kind: 'chart', link: 0, market: null, chosen: step }));
    },
    [store],
  );
}
function Charts({ close }: { close: () => void }) {
  const now = useDesk(),
    n = charts(now.desk).length,
    to = useCharts();
  return (
    <>
      <small className="popName">Charts</small>
      <div className="countGrid">
        {COUNTS.map((c) => (
          <button
            key={c}
            data-start={c === n ? '' : undefined}
            aria-pressed={c === n}
            aria-label={c + (c === 1 ? ' chart' : ' charts')}
            onClick={() => {
              to(c);
              close();
            }}
          >
            <Cells n={c} />
            <span>{c}</span>
          </button>
        ))}
      </div>
    </>
  );
}
/** The small pictures and the words beside the names. They come once somebody is about to open that list, and until then their places are empty. */
const Glimpses = later<{ kind: string; words?: boolean }>(() => import('./Glimpse').then((m) => m.About));
function Glimpse({ kind, words = false }: { kind: string; words?: boolean }) {
  const { is: Is } = Glimpses.useWay(true);
  return Is ? <Is kind={kind} words={words} /> : words ? '\u00a0' : <i className="glimpse" />;
}
function Add({ close }: { close: () => void }) {
  const { store, hand } = useBench();
  return (
    <>
      <small className="popName">Press, or drag to a place</small>
      <div className="addGrid">
        {parts.map((p, i) => (
          <button
            key={p.kind}
            data-start={i ? undefined : ''}
            onClick={(e) => {
              const id = store.add(p.kind);
              close();
              if (id) hand.go(id, e.detail === 0);
            }}
            onPointerDown={(e) => hand.drag(e.nativeEvent, { kind: p.kind, name: p.name }, close)}
          >
            <span>
              <b>{p.name}</b>
              <small>
                <Glimpse kind={p.kind} words />
              </small>
            </span>
            <Glimpse kind={p.kind} />
          </button>
        ))}
      </div>
    </>
  );
}
function Row({ s, close }: { s: SetUp; close: () => void }) {
  const { store, room } = useBench(),
    now = useDesk(),
    [naming, name] = useState<string | null>(null),
    n = now.desks.all.indexOf(s) + 1;
  // Whoever types a name and presses somewhere else meant it.
  const done = () => {
    if (naming?.trim() && naming.trim() !== s.name && store.read().desks.all.some((x) => x.id === s.id && x.name === s.name))
      store.commit(rename(store.read().desks, s.id, naming), 'Renamed');
    name(null);
  };
  if (naming != null)
    return (
      <form
        className="deskRow"
        onSubmit={(e) => {
          e.preventDefault();
          done();
        }}
      >
        <div className="field">
          <input
            autoFocus
            aria-label="Name"
            spellCheck={false}
            maxLength={32}
            value={naming}
            onFocus={(e) => e.target.select()}
            onChange={(e) => name(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                name(null);
              }
            }}
            onBlur={done}
          />
        </div>
      </form>
    );
  return (
    <div className="deskRow">
      <button
        aria-pressed={now.desks.on === s.id}
        data-start={now.desks.on === s.id ? '' : undefined}
        onClick={() => {
          store.open(s.id);
          close();
        }}
      >
        <b>{s.name}</b>
        <small>
          {s.made
            ? touched(s, now.width)
              ? 'Changed by you'
              : TOLD[s.made].words
            : s.at[now.width]
              ? 'Yours'
              : 'Yours, fitted to this screen'}
        </small>
        {n < 10 && <kbd>{keys('alt ' + n)}</kbd>}
      </button>
      <button
        className="tool"
        title="In its own window"
        aria-label={s.name + ' in its own window'}
        onClick={() => {
          close();
          room(s.id);
        }}
      >
        <Icon name="north" size={12} />
      </button>
      {s.made ? (
        touched(s, now.width) && (
          <button
            className="tool"
            title="Back to how it came"
            aria-label={s.name + ' back to how it came'}
            onClick={() => store.commit(asItCame(now.desks, s.id, now.width), s.name + ' as it came', { say: true })}
          >
            <Icon name="history" size={12} />
          </button>
        )
      ) : (
        <>
          <button className="tool" title="Rename" aria-label={'Rename ' + s.name} onClick={() => name(s.name)}>
            <Icon name="edit" size={12} />
          </button>
          <button
            className="tool"
            title="Delete"
            aria-label={'Delete ' + s.name}
            onClick={() => store.commit(drop(now.desks, s.id), s.name + ' deleted', { say: true })}
          >
            <Icon name="close" size={12} />
          </button>
        </>
      )}
    </div>
  );
}
function SetUps({ close }: { close: () => void }) {
  const { store } = useBench(),
    now = useDesk(),
    [text, type] = useState(''),
    own = now.desks.all.filter((s) => !s.made && !s.research);
  return (
    <>
      <small className="popName">Ready made</small>
      {PRESETS.map((r) => now.desks.all.find((s) => s.made === r)).map((s) => s && <Row key={s.id} s={s} close={close} />)}
      {!!own.length && <small className="popName">Yours</small>}
      {own.map((s) => (
        <Row key={s.id} s={s} close={close} />
      ))}
      <form
        className="saveAs"
        onSubmit={(e) => {
          e.preventDefault();
          store.commit(keepAs(now.desks, text || 'My desk', now.width, now.desk), 'Saved');
          type('');
          close();
        }}
      >
        <div className="field">
          <input
            aria-label="Name for this desk"
            placeholder="Save this desk as"
            spellCheck={false}
            maxLength={32}
            value={text}
            onChange={(e) => type(e.target.value)}
          />
          <button type="submit">
            Save <kbd>{keys('alt S')}</kbd>
          </button>
        </div>
      </form>
      {!!now.desks.gone.length && (
        <>
          <small className="popName">Deleted</small>
          {[...now.desks.gone]
            .reverse()
            .slice(0, 4)
            .map((s) => (
              <div className="deskRow" key={s.id}>
                <button
                  onClick={() => {
                    store.back(s.id);
                    close();
                  }}
                >
                  <b>{s.name}</b>
                  <small>Bring back</small>
                </button>
              </div>
            ))}
        </>
      )}
      <div className="undoRow">
        <button disabled={!now.undo} onClick={store.undo}>
          Undo<kbd>{keys('alt Z')}</kbd>
        </button>
        <button disabled={!now.redo} onClick={store.redo}>
          Redo<kbd>{keys('alt shift Z')}</kbd>
        </button>
      </div>
    </>
  );
}
const BACK = {
  lead: 'Back returns this desk to how it was, and the order with it.',
  hint: (from: string) => `Keep ${base(from)} to leave both as they are.`,
};
/** `alone`: over a desk in its own window, where only that desk has a name. */
export function DeskBar({ alone = false }: { alone?: boolean }) {
  const bench = useBench(),
    { store } = bench,
    { go } = useUnasked(),
    now = useDesk(),
    { ask, question } = useOrderAsk(bench, bench.separate ? BACK : null, now.turned),
    on = now.setUp,
    n = charts(now.desk).length,
    // Whoever came from the film finds its desk again beside the others, also after they looked at another one.
    film = useContext(DeskSeat)?.desk ?? null;
  const shown = alone ? [on] : pinned(now.desks, film, now.width === 'ultra');
  return (
    <>
      {shown.map((s) => (
        <button
          key={s.id}
          className={s.id === on.id ? 'active' : ''}
          aria-pressed={s.id === on.id}
          title={s.name}
          aria-label={s.name}
          onClick={() => store.open(s.id)}
        >
          <Icon name={s.made === 'focus' ? 'candles' : 'desk'} size={13} />
          <span className="deskName">{s.name}</span>
        </button>
      ))}
      <Pop kind="deskList" label="Desks" data-desks="" className="tool" face={<Icon name="down" size={13} />}>
        {(close) => <SetUps close={close} />}
      </Pop>
      <Pop
        kind="deskCharts"
        label={'How many charts, now ' + n}
        data-charts=""
        className="tool"
        face={
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden>
            <path d="M3 4h18v16H3zM12 4v16M3 12h18" />
          </svg>
        }
      >
        {(close) => <Charts close={close} />}
      </Pop>
      <Pop
        kind="deskAdd"
        label="Add a box"
        data-add=""
        className="tool"
        face={<Icon name="plus" size={14} />}
        onPointerEnter={Glimpses.near}
        onFocus={Glimpses.near}
      >
        {(close) => <Add close={close} />}
      </Pop>
      {now.turned && (
        <button
          className="backTo"
          title={'Back to the desk as it was · ' + keys('alt B')}
          data-back=""
          onClick={() => {
            const back = () => {
              const from = store.back1();
              if (from) go('desk', from);
            };
            if (now.turned) ask(now.turned.from, back);
          }}
        >
          <Icon name="back" size={13} />
          Back
        </button>
      )}
      {question}
    </>
  );
}
export { base };
