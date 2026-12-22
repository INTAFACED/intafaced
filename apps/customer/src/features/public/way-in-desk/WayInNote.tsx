import type { ReactNode } from 'react';
import { Pane } from '@intafaced/ui/app';
import { WayInDesk } from './WayInDesk';

/** External: One short task for a person who isn't signed in, on the desktop way in: what it is, its words and its keys. */
export function WayInNote({
  title,
  sub,
  room,
  children,
  keys,
}: {
  title: string;
  sub?: string;
  room?: string;
  children: ReactNode;
  keys?: ReactNode;
}) {
  return (
    <WayInDesk
      label={title}
      room={room}
      task={
        <Pane level={1} title={title} sub={sub}>
          <div className="wy-words">
            {children}
            {keys !== undefined && <div className="wy-keys">{keys}</div>}
          </div>
        </Pane>
      }
    />
  );
}
