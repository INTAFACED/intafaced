import { useSyncExternalStore, type JSX } from 'react';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Counter } from './counter.tsx';
import { inRupiah, Rupiah } from './rupiah.tsx';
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
    day = useToday(props.engine);
  return (
    <>
      <Pane className="till-box" label={pays ? 'Pay a shop' : 'Take a payment'}>
        <Counter {...props} />
      </Pane>
      {day && anyIn(day) && !pays ? (
        <Pane className="till-box">
          <Today day={day} to={props.to} />
        </Pane>
      ) : null}
    </>
  );
}
