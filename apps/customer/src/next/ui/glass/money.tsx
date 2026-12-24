/**
 * Money: where it lies and how it flows. The picture stays all the time; the form beside it is always ready, and what is typed there is poured in
 * the picture at once. Money that waits for the person stands above the form and is answered there.
 */
import { useContext, useEffect, useMemo, useRef, useSyncExternalStore, type JSX } from 'react';
import type { Where } from '../../plug/money.ts';
import { Guard } from '../columns/guard.tsx';
import { useGap, useWhy } from '../columns/state.tsx';
import { ColIs, HouseIs, Sign, cash, useKnown, useOpen, usePlug, type Col, type House } from '../columns/kit.tsx';
import { PageOf, titleOf } from '../columns/pages.tsx';
import { keyOf, type Page } from '../columns/trail.ts';
import { Form, MoveCard, Review, Waits, draftOf, planOf, useTill } from './money-form.tsx';
import { Costs, Lately, Months, Years } from './money-lately.tsx';
import { Picture, Scale } from './money-picture.tsx';
import { Pane } from './pool.tsx';
import { Stage, type RoomProps } from './stage.tsx';
import { useWould } from './would.ts';
import './money.css';

/** What opens beside the picture. Anything else (a coin, a trade) rises over the room as it does at Home. */
const BESIDE: ReadonlySet<string> = new Set([
    'add',
    'people',
    'send',
    'shift',
    'suremoney',
    'move',
    'place',
    'line',
    'told',
    'activity',
    'done',
  ]),
  FILLS: ReadonlySet<string> = new Set(['add', 'people', 'send', 'shift']);
const WIDE = matchMedia('(min-width:2500px) and (min-height:1150px)');
const HOME: Col = { lane: 'home', at: 0, pick: null, span: 1, rows: 26, next: null, from: null };

export function MoneyRoom({ trail, back, shut }: RoomProps): JSX.Element {
  const house = useContext(HouseIs),
    plug = usePlug(),
    last = trail.at(-1),
    over = !!last && !BESIDE.has(last.k),
    side = over ? undefined : last,
    [t, set] = useTill(side);
  useKnown(plug.money?.ways);
  useKnown(plug.holdings);
  // From a page beside the picture the next one opens after it; whatever rises over the room starts anew.
  const inner = useMemo<House>(
    () => ({ ...house, open: (lane, at, id, page, walk) => house.open(page && !BESIDE.has(page.k) ? 'home' : lane, at, id, page, walk) }),
    [house],
  );
  const col = useMemo<Col>(() => ({ ...HOME, ...(trail.length ? { lane: 'stage', at: trail.length - 1 } : {}) }), [trail.length]),
    typed = useWould((x) => x.money),
    d = typed ?? (side?.k === 'suremoney' ? side.draft : draftOf(plug, t)),
    plan = planOf(plug, t, d),
    waits = (useKnown(plug.money?.moves) ?? [])
      .filter((m) => m.needs && !m.endedAt)
      .sort((a, b) => Number(side?.k === 'move' && side.id === b.id) - Number(side?.k === 'move' && side.id === a.id));
  // Somebody whose wallet is empty can't move anything out of it, so the form begins with bringing money in.
  const wide = useSyncExternalStore(
      (f) => {
        WIDE.addEventListener('change', f);
        return () => WIDE.removeEventListener('change', f);
      },
      () => WIDE.matches,
    ),
    places = useKnown(plug.money?.places),
    begun = useRef(false);
  useEffect(() => {
    if (begun.current || !places) return;
    begun.current = true;
    if (!side && Number(places.find((p) => p.where === 'wallet')?.value ?? 0) === 0) set({ mode: 'add', from: 'trading', to: 'wallet' });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the places are first known: later the person chooses
  }, [places]);
  const form = !side || FILLS.has(side.k),
    away = !!house.elsewhere?.({ room: 'money', part: 'move' }),
    pour = (from: Where, to: Where, text: string): void => {
      if (away) {
        house.open('home', 0, '', { k: 'shift', from, to });
        return;
      }
      shut();
      set({ mode: 'move', from, to, text });
    };
  return (
    <HouseIs.Provider value={inner}>
      <div className="money">
        <Scale>
          <Picture plan={plan} pour={pour} to={t.who?.address ?? null}>
            <Total />
          </Picture>
        </Scale>
        <Lately />
        <Months />
        {wide ? <Years /> : null}
        <div className="hand">
          {waits.length ? (
            <Pane className="m-waits" needs label="Waits for you">
              {waits.map((m) => (
                <Waits key={m.id} m={m} />
              ))}
            </Pane>
          ) : null}
          <Pane className="m-hand" edge={20} label="Move, send, add">
            {side && !form ? (
              <button type="button" className="m-back" onClick={() => (trail.length > 1 ? back(trail.length - 2) : shut())}>
                <Sign of="go" />
                {trail.length > 1 ? titleOf(plug, trail.at(-2)!) : 'Back'}
              </button>
            ) : null}
            <div className="m-scroll" key={form ? 'form' : keyOf(side!)}>
              <Guard>
                {form ? (
                  <ColIs.Provider value={HOME}>{away ? <Doors /> : <Form t={t} set={set} />}</ColIs.Provider>
                ) : (
                  <Beside page={side!} col={col} />
                )}
              </Guard>
            </div>
          </Pane>
          {(form && t.mode !== 'send') || (form && wide) || side?.k === 'suremoney' || side?.k === 'move' ? <Costs /> : null}
        </div>
      </div>
      {over ? <Stage trail={trail} back={back} shut={shut} /> : null}
    </HouseIs.Provider>
  );
}
/** The ways to move money, where another product of the house has them. */
function Doors(): JSX.Element {
  const open = useOpen(),
    all: readonly (readonly [string, string, string, Page])[] = [
      ['in', 'Add money', 'To trade with, or to keep.', { k: 'add' }],
      ['person', 'Send', 'To any address.', { k: 'people' }],
      ['out', 'Withdraw', 'From trading to your wallet.', { k: 'shift', from: 'trading', to: 'wallet' }],
    ];
  return (
    <div className="m-doors">
      {all.map(([sign, name, words, to]) => (
        <button key={name} type="button" onClick={() => open('', to)}>
          <Sign of={sign} />
          <span>
            <b>{name}</b>
            <small>{words}</small>
          </span>
          <Sign of="go" />
        </button>
      ))}
    </div>
  );
}
/** After a review the receipt takes its place, so that nobody goes back to a review that was sent. */
function Beside({ page, col }: { page: Page; col: Col }): JSX.Element {
  if (page.k === 'suremoney')
    return (
      <ColIs.Provider value={HOME}>
        <Review draft={page.draft} />
      </ColIs.Provider>
    );
  return (
    <ColIs.Provider value={col}>
      {page.k === 'move' ? (
        <MoveCard id={page.id} />
      ) : (
        <div className="columns">
          <PageOf page={page} />
        </div>
      )}
    </ColIs.Provider>
  );
}
function Total(): JSX.Element {
  const plug = usePlug(),
    a = useKnown(plug.account),
    may = useKnown(plug.money?.mayLeave),
    gaps = useKnown(plug.money?.gaps) ?? [],
    why = useWhy('Your account', plug.account),
    gap = useGap(plug.account),
    [whole, cents] = (a?.everything ? cash(a.everything) : gap).split('.');
  return (
    <Pane className="m-total" label="All your money">
      <h2>All your money</h2>
      <strong>
        {whole}
        {cents ? <i>.{cents}</i> : null}
      </strong>
      <p>{why ?? (may ? `${cash(may)} of it can leave now` : a && !a.everything ? 'The sum can’t be shown here yet.' : ' ')}</p>
      {gaps.map((g) => (
        <p key={g.id} className="warn">
          {g.words}
        </p>
      ))}
    </Pane>
  );
}
