// Which desk, how many charts, one more box: the three things a hand wants from above.
import { useCallback, useContext } from 'react';
import { DeskSeat } from '../../../base/desk-entry';
import { base, Icon } from '../core';
import { useBench, useDesk } from './Boxes';
import { charts, pinned, type Box } from './desks';
import { useOrderAsk, useUnasked } from './order-ask';
import { Pop } from './Pop';
import { later } from '../../columns/later.tsx';
import { keys } from '../../../base/keys';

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
/** What the three lists hold. */
const Held = later<{ is: 'desks' | 'charts' | 'add'; close: () => void }>(() => import('./DeskLists').then((m) => m.Held));
/** The lists lie behind a press, so they come with what else a press can open (`WAY_OUT`). */
export const deskLists = Held.prefetch;
/** The small pictures and the words beside the names. They come once somebody is about to open that list, and until then their places are empty. */
export const Glimpses = later<{ kind: string; words?: boolean }>(() => import('./Glimpse').then((m) => m.About));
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
        {(close) => <Held is="desks" close={close} />}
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
        {(close) => <Held is="charts" close={close} />}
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
        {(close) => <Held is="add" close={close} />}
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
