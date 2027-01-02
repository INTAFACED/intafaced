/** Get paid on the phone: the same room, one pane under the other, and what a thumb holds. */
import { useContext, type JSX } from 'react';
import type { GetPaidPart } from '../../../plug/rooms/get-paid.ts';
import { HouseIs, useKnown, useSomeRead } from '../../columns/kit.tsx';
import { useKeepsSpending } from '../../columns/pieces.tsx';
import { Hold as Held } from '../../glass/hold.tsx';
import { useOpens } from '../../phone/opens.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import type { BoxProps, Here } from './kit.tsx';
import { Room } from './room.tsx';

const Box = ({ title, more, className, children }: BoxProps): JSX.Element => (
  <Pane className={`gr-box ${className ?? ''}`} {...(title ? { label: title } : {})}>
    {title ? (
      <div className="ttl">
        <h2>{title}</h2>
        {more ? <span>{more}</span> : null}
      </div>
    ) : null}
    {children}
  </Pane>
);
const Hold: Here['Hold'] = ({ off, go, children }) => (
  <Held off={off} go={go} thumb>
    {children}
  </Held>
);
export function GetPaidPhone({ plug, engine, at, to, door }: ScreenProps<GetPaidPart>): JSX.Element {
  const open = useOpens(),
    { leave } = useContext(HouseIs),
    rooms = useSomeRead(plug.more?.rooms);
  return (
    <Room
      engine={engine}
      at={at}
      to={to}
      door={door}
      Box={Box}
      Hold={Hold}
      trade={(amount) => open({ k: 'shift', from: 'wallet', to: 'trading', amount }, -1)}
      money={(page) => open(page, -1)}
      spends={useKeepsSpending()}
      has={(room) => rooms.some((one) => one.name === room)}
      go={(room) => leave?.({ room: 'more', part: room })}
    />
  );
}
