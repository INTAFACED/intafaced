import type { ReactNode } from 'react';
import { Key, Pane } from '@intafaced/ui/app';
import { WayInDesk } from './WayInDesk';

export type WayInKey = { label: string; testId?: string } & ({ href: string } | { onPress: () => void; disabled?: boolean });

/** External: One short task for a person who isn't signed in, on the desktop way in: what it is, its words and its keys. */
export function WayInNote({
  title,
  sub,
  room,
  children,
  keys,
  rail = false,
}: {
  title: string;
  sub?: string;
  room?: string;
  children: ReactNode;
  keys: readonly WayInKey[];
  rail?: boolean;
}) {
  return (
    <WayInDesk
      label={title}
      room={room}
      rail={rail}
      task={
        <Pane level={1} title={title} sub={sub}>
          <div className="wy-words">
            {children}
            <div className="wy-keys">
              {keys.map(({ label, testId, ...press }, index) => (
                <Key key={label} variant={index === 0 ? 'lime' : 'line'} data-testid={testId} {...press}>
                  {label}
                </Key>
              ))}
            </div>
          </div>
        </Pane>
      }
    />
  );
}
