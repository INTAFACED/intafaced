import type { ReactNode } from 'react';
import type { Dec, Time } from '../../../plug';
import { PayRow } from '../../rooms/payday/win-row.tsx';
import { usePlug, useShell } from '../core';
import './pay.css';

export interface PayLineProps {
  net: Dec;
  closedAt: Time;
  /** `receipt`: a line of its own, with what it covers. `word`: the button alone, in a row that is that trade already. */
  as: 'receipt' | 'word';
  /** What stands there while this win pays nothing. */
  or?: ReactNode;
}
/** The press opens the same review as on the phone, over Money. Nothing moves before the yes there. */
export function PayLine({ net, closedAt, as, or }: PayLineProps) {
  const plug = usePlug(),
    { go } = useShell();
  return (
    <PayRow
      plug={plug}
      or={or}
      of={{ is: 'closed', net, closedAt }}
      draw={(words, button, { draft }) => {
        const press = () => go('money', undefined, `safe:${draft.to}:${draft.amount}`);
        return as === 'word' ? (
          <button
            type="button"
            className="payWord"
            onClick={(e) => {
              e.stopPropagation();
              press();
            }}
          >
            {button}
          </button>
        ) : (
          <div className="payLine">
            <button type="button" className="minor" onClick={press}>
              {button}
            </button>
            <small>{words}</small>
          </div>
        );
      }}
    />
  );
}
