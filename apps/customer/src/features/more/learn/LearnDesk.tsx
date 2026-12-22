import type { ReactNode } from 'react';
import { Pane, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';

export function LearnDesk({
  label,
  sideLabel,
  title,
  back,
  side,
  children,
}: {
  label: string;
  sideLabel: string;
  title: string;
  back: ReactNode;
  side: ReactNode;
  children: ReactNode;
}) {
  return (
    <div data-system="app" className="app-shell app-scope ln-room ln-learn" data-room="learn">
      <Workspace testId="learn-desk" label={label} sideLabel={sideLabel} side={side}>
        <Pane level={1} title={title} sub={back} />
        {children}
      </Workspace>
    </div>
  );
}
