import { useState, useSyncExternalStore, type JSX } from 'react';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Counter, type Typed } from './counter.tsx';
import { inRupiah, Rupiah } from './rupiah.tsx';
import { TheyRead } from './they-read.tsx';
import { anyIn, Today, useToday } from './today.tsx';

export function Till(props: ScreenProps<TillPart>): JSX.Element {
  const { owner, rupiah } = props.engine,
    user = useSyncExternalStore(owner.watch, owner.read, owner.read);
  return user && rupiah && inRupiah(props.at) ? (
    <Rupiah key={user} part={rupiah} at={props.at} to={props.to} pane={Pane} />
  ) : (
    <InDollars {...props} />
  );
}
function InDollars(props: ScreenProps<TillPart>): JSX.Element {
  const pays = props.at.startsWith('pay/'),
    day = useToday(props.engine),
    [typed, typing] = useState<Typed>({ title: '', amount: null });
  return (
    <>
      <Pane className="till-box" label={pays ? 'Pay a shop' : 'Take a payment'}>
        <Counter {...props} typing={typing} />
      </Pane>
      {/* An empty day beside a code that waits says nothing the code doesn't. */}
      {day && !pays && (props.at === '' || anyIn(day)) ? (
        <Pane className="till-box">
          <Today day={day} to={props.to} />
          {props.at === '' && !anyIn(day) ? <TheyRead typed={typed} /> : null}
        </Pane>
      ) : null}
    </>
  );
}
