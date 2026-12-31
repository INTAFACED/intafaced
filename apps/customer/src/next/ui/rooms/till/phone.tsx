import type { JSX } from 'react';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Counter } from './counter.tsx';

export function Till(props: ScreenProps<TillPart>): JSX.Element {
  return (
    <Pane className="till-box" label={props.at.startsWith('pay/') ? 'Pay a shop' : 'Take a payment'}>
      <Counter {...props} />
    </Pane>
  );
}
