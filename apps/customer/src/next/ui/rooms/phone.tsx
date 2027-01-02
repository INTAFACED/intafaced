/** The rooms that came later, on the phone. Each is one line in `SCREENS`; without a name in the address stands everything they can do. */
import { lazy, Suspense, useLayoutEffect, useRef, type JSX } from 'react';
import { Feedback } from '../../base/feedback.tsx';
import { EVERYTHING_TITLE } from '../../base/more-of.ts';
import { useOpens } from '../phone/opens.ts';
import { Pane } from '../phone/pool.tsx';
import { screen, useStands, type Screens } from './frame.tsx';
import { Rows } from './row.tsx';
import type { RoomsProps } from './screen.ts';
import { useThings } from './things.ts';
import './rooms.css';

/** `card: screen(() => import('./card/phone.tsx').then((m) => m.CardPhone)),` */
const SCREENS: Screens = {
  till: screen(() => import('./till/phone.tsx').then((m) => m.Till)),
  shop: screen(() => import('./shop/phone.tsx').then((m) => m.YourShop)),
  pay: screen(() => import('./pay/phone.tsx').then((m) => m.PayPhone)),
  passes: screen(() => import('./passes/phone.tsx').then((m) => m.PassesPhone)),
  savings: screen(() => import('./savings/phone.tsx').then((m) => m.SavingsPhone)),
  card: screen(() => import('./card/phone.tsx').then((m) => m.CardPhone)),
  'get-paid': screen(() => import('./get-paid/phone.tsx').then((m) => m.GetPaidPhone)),
  payouts: screen(() => import('./payouts/phone.tsx').then((m) => m.PayoutsPhone)),
  ai: screen(() => import('./your-ai/phone.tsx').then((m) => m.YourAIPhone)),
  borrow: screen(() => import('./borrow/phone.tsx').then((m) => m.BorrowPhone)),
  group: screen(() => import('./group/phone.tsx').then((m) => m.GroupPhone)),
  limits: screen(() => import('./limits/phone.tsx').then((m) => m.LimitsPhone)),
  fees: screen(() => import('./fees/phone.tsx').then((m) => m.FeesPhone)),
};

/** The till speaks Spanish too, and so does the line above it. It comes with the till, so that no other room loads that. */
const TillHead = lazy(() => import('./till/head.tsx').then((m) => ({ default: m.TillHead })));
const Head = ({ title, back }: { title: string; back: (() => void) | undefined }): JSX.Element => (
  <header className="rm-back">
    <button type="button" className="back-to" onClick={back}>
      ← Back
    </button>
    <h1>{title}</h1>
    <Feedback />
  </header>
);

export function Rooms(props: RoomsProps): JSX.Element {
  const { at, back } = props,
    {
      room,
      inside,
      shut = false,
    } = useStands(SCREENS, props, (say) => (
      <Pane className="rm-words">
        <p className="words">{say}</p>
      </Pane>
    )),
    page = useRef<HTMLElement>(null),
    title = at?.startsWith('till/pay/') ? 'Pay' : room ? room.title : EVERYTHING_TITLE;
  // Another part begins at its first line.
  useLayoutEffect(() => {
    if (at !== null) page.current?.closest('.room')?.scrollTo({ top: 0 });
  }, [at]);
  return (
    <main className={`rm${room && !shut ? '' : ' rm-all'}`} ref={page} data-room={room?.name}>
      {room?.name === 'till' ? (
        <Suspense fallback={<Head title={title} back={back} />}>
          <TillHead pays={title === 'Pay'} back={back} />
        </Suspense>
      ) : (
        <Head title={title} back={back} />
      )}
      {inside}
      {room && !shut ? null : <Everything {...props} />}
    </main>
  );
}
function Everything({ plug }: RoomsProps): JSX.Element {
  const open = useOpens();
  return (
    <>
      {useThings(plug, (page) => open(page, -1), true).map((one) => (
        <Pane key={one.under} label={one.title}>
          <div className="ttl">
            <h2>{one.title}</h2>
          </div>
          <Rows of={one} />
        </Pane>
      ))}
    </>
  );
}
