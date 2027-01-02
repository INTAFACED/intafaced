/** Moving, sending and adding money from anywhere in the app: the same hand as in the money room, in the sheet. */
import { useContext, useMemo, useRef, type JSX } from 'react';
import { ColIs, HouseIs, type Col } from '../columns/kit.tsx';
import { useOn } from '../columns/kept.ts';
import { nowhere } from '../columns/later.tsx';
import { useMove } from '../columns/state-move.tsx';
import { paysOf, type Page } from '../columns/trail.ts';
import { GlassCollect, GlassPaid, GlassSurePay } from '../pay/glass.tsx';
import { useAsking, WalletAsking } from '../pay/wallet-asks.tsx';
import { Form, MoveCard, Review, Waits, useCameFor, useTill } from './money-form.tsx';
import './money.css';

const FILLS: ReadonlySet<string> = new Set(['shift', 'send', 'people', 'add', 'pay']),
  ENDS: ReadonlySet<string> = new Set(['suremoney', 'move', 'surepay', 'paid', 'collect']);
export const isMoney = (p: Page): boolean => FILLS.has(p.k) || ENDS.has(p.k);
/** The way back to a payment, while the money for it is brought over. */
export const TO_PAYMENT = 'Back to the payment';
/** Where the pages about money begin that lie on top. */
export const moneyFrom = (trail: readonly Page[]): number => trail.findIndex((_, i) => trail.slice(i).every(isMoney));
const HOME: Col = { lane: 'home', at: 0, pick: null, span: 1, rows: 26, next: null, from: null };
/** The form stays mounted under its review, so that Escape finds everything that was typed. After the review the move takes the place of both, so nobody goes back to a review that was sent. */
export function MoneyIn({ trail }: { trail: readonly Page[] }): JSX.Element {
  const last = trail.at(-1)!,
    house = useContext(HouseIs),
    first = moneyFrom(trail),
    n = trail.findLastIndex((p) => FILLS.has(p.k)),
    page = n >= first ? trail[n] : undefined,
    [t, set] = useTill(page),
    box = useRef<HTMLDivElement>(null);
  // The form begins as "Move" and turns into what was asked for only then: the amount that had the focus goes, and "Add money" has none.
  useOn([t.mode], () => {
    if (nowhere()) box.current?.closest<HTMLElement>('[role=dialog]')?.focus({ preventScroll: true });
  });
  const here = useMemo<Col>(() => ({ ...HOME, lane: 'stage', at: n }), [n]),
    after = useMemo<Col>(() => (first > 0 ? { ...HOME, lane: 'stage', at: first - 1 } : HOME), [first]);
  useCameFor(last, () => {
    const pays = paysOf(last);
    if (pays) house.open(after.lane, after.at, '', pays);
  });
  return (
    <div className="money in-sheet" ref={box}>
      {page ? (
        <div hidden={last !== page}>
          <ColIs.Provider value={here}>
            <Form t={t} set={set} pays={paysOf(page)} />
          </ColIs.Provider>
        </div>
      ) : null}
      {last.k === 'suremoney' ? (
        <ColIs.Provider value={after}>
          <Review key={JSON.stringify(last.draft)} draft={last.draft} pays={last.pays ?? null} />
        </ColIs.Provider>
      ) : last.k === 'move' ? (
        <ColIs.Provider value={after}>
          <MoveIn key={last.id} id={last.id} />
        </ColIs.Provider>
      ) : last.k === 'surepay' ? (
        <ColIs.Provider value={after}>
          <GlassSurePay key={JSON.stringify(last.draft)} draft={last.draft} />
        </ColIs.Provider>
      ) : last.k === 'paid' ? (
        <ColIs.Provider value={after}>
          <GlassPaid key={last.id} id={last.id} />
        </ColIs.Provider>
      ) : last.k === 'collect' ? (
        <ColIs.Provider value={after}>
          <GlassCollect />
        </ColIs.Provider>
      ) : null}
    </div>
  );
}
/** Money that waits for the person is answered on top of its own page. */
function MoveIn({ id }: { id: string }): JSX.Element {
  const { move: m } = useMove(id);
  useAsking();
  return (
    <>
      <WalletAsking />
      {m?.needs && !m.endedAt ? (
        <>
          <header className="f-head">
            <b>This move</b>
            <small>{m.canStop ? 'Nothing sent yet' : ''}</small>
          </header>
          <div className="m-waits">
            <Waits m={m} />
          </div>
        </>
      ) : null}
      <MoveCard id={id} />
    </>
  );
}
