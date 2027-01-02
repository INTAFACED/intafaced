/** The rooms that came later, on a laptop. Each is one line in `SCREENS`; without a name in the address stands everything they can do. */
import { lazy, Suspense, useContext, type JSX } from 'react';
import { EVERYTHING_TITLE } from '../../base/more-of.ts';
import { HouseIs } from '../columns/kit.tsx';
import { Title } from '../glass/parts.tsx';
import { Pane } from '../glass/pool.tsx';
import { screen, useStands, type Screens } from './frame.tsx';
import { Rows } from './row.tsx';
import type { RoomsProps } from './screen.ts';
import { useThings } from './things.ts';
import './rooms.css';

/** `card: screen(() => import('./card/laptop.tsx').then((m) => m.Card)),` */
const SCREENS: Screens = {
  till: screen(() => import('./till/laptop.tsx').then((m) => m.Till)),
  shop: screen(() => import('./shop/laptop.tsx').then((m) => m.YourShop)),
  pay: screen(() => import('./pay/laptop.tsx').then((m) => m.Pay)),
  passes: screen(() => import('./passes/laptop.tsx').then((m) => m.Passes)),
  savings: screen(() => import('./savings/laptop.tsx').then((m) => m.Savings)),
  card: screen(() => import('./card/laptop.tsx').then((m) => m.Card)),
  'get-paid': screen(() => import('./get-paid/laptop.tsx').then((m) => m.GetPaid)),
  payouts: screen(() => import('./payouts/laptop.tsx').then((m) => m.Payouts)),
  ai: screen(() => import('./your-ai/laptop.tsx').then((m) => m.YourAI)),
  borrow: screen(() => import('./borrow/laptop.tsx').then((m) => m.Borrow)),
  group: screen(() => import('./group/laptop.tsx').then((m) => m.Group)),
  limits: screen(() => import('./limits/laptop.tsx').then((m) => m.Limits)),
  fees: screen(() => import('./fees/laptop.tsx').then((m) => m.FeesPage)),
};

/** The till says its name in its own language, as on the phone. */
const TillTitle = lazy(() => import('./till/head.tsx').then((m) => ({ default: m.TillTitle })));

export function Rooms(props: RoomsProps): JSX.Element {
  const {
    room,
    inside,
    shut = false,
  } = useStands(SCREENS, props, (say, title) => (
    <Pane className="rm-words" label={title}>
      <Title>{title}</Title>
      <p className="words">{say}</p>
    </Pane>
  ));
  return (
    <main className={`rm${room && !shut ? '' : ' rm-all'}`} data-room={room?.name}>
      {!room || shut ? null : room.name === 'till' ? (
        <Suspense fallback={<h1>{room.title}</h1>}>
          <TillTitle pays={!!props.at?.startsWith('till/pay/')} />
        </Suspense>
      ) : (
        <h1>{room.title}</h1>
      )}
      {inside}
      {room && !shut ? null : <Everything {...props} />}
    </main>
  );
}
function Everything({ plug }: RoomsProps): JSX.Element {
  const { open } = useContext(HouseIs),
    all = useThings(plug, (page) => open('home', 0, '', page), false);
  return (
    <>
      <h1>{EVERYTHING_TITLE}</h1>
      {all.map((one) => (
        <Pane key={one.under} label={one.title}>
          <Title>{one.title}</Title>
          <Rows of={one} />
        </Pane>
      ))}
    </>
  );
}
