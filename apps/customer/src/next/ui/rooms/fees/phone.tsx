/** What everything costs, on the phone: one under the other. */
import type { JSX, ReactNode } from 'react';
import type { FeesPart } from '../../../plug/rooms/fees.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { FromWallet, Leader, Moving, Rest, Trading } from './parts.tsx';

const head = (words: string, mark?: ReactNode): JSX.Element => (
  <div className="ttl">
    <h2>
      {words} {mark}
    </h2>
  </div>
);
export function FeesPhone({ engine }: ScreenProps<FeesPart>): JSX.Element {
  const now = { engine, head };
  return (
    <>
      <Pane className="fe-pane" label="Trading">
        <Trading {...now} />
      </Pane>
      <Pane className="fe-pane" label="Everything else">
        <FromWallet {...now} />
        <Leader {...now} />
        <Moving {...now} />
        <Rest {...now} />
      </Pane>
    </>
  );
}
