/** Get paid on the laptop: the same room in panes of glass, side by side. */
import { useContext, type JSX } from 'react';
import type { GetPaidPart } from '../../../plug/rooms/get-paid.ts';
import { HouseIs, useKnown, useSomeRead } from '../../columns/kit.tsx';
import { useKeepsSpending } from '../../columns/pieces.tsx';
import { Hold as Held } from '../../glass/hold.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import type { BoxProps, Here } from './kit.tsx';
import { Room } from './room.tsx';

const Box = ({ title, more, className, children }: BoxProps): JSX.Element => (
  <Pane className={`gr-box ${className ?? ''}`} {...(title ? { label: title } : {})}>
    {title ? <Title more={more}>{title}</Title> : null}
    {children}
  </Pane>
);
const Hold: Here['Hold'] = ({ off, go, children }) => (
  <Held off={off} go={go}>
    {children}
  </Held>
);
export function GetPaid({ plug, engine, at, to, door }: ScreenProps<GetPaidPart>): JSX.Element {
  const { open, leave } = useContext(HouseIs),
    rooms = useSomeRead(plug.more?.rooms);
  return (
    <Room
      engine={engine}
      at={at}
      to={to}
      door={door}
      Box={Box}
      Hold={Hold}
      trade={(amount) => open('home', 0, 'shift', { k: 'shift', from: 'wallet', to: 'trading', amount })}
      money={(page) => open('home', 0, page.k, page)}
      spends={useKeepsSpending()}
      has={(room) => rooms.some((one) => one.name === room)}
      go={(room) => leave?.({ room: 'more', part: room })}
    />
  );
}
