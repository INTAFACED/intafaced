import type { ReactNode } from 'react';
import { Pane, PaneRow, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { t as copyText } from '../copy';

export function ReaderDesk({
  visitor = false,
  meta,
  outline,
  side,
  children,
}: {
  visitor?: boolean;
  meta: ReactNode;
  outline?: ReactNode;
  side: ReactNode;
  children: ReactNode;
}) {
  const article = <div className="ln-article">{children}</div>;
  return (
    <div data-system="app" className="app-shell app-scope ln-room ln-reader" data-academy-visitor={visitor ? 'true' : undefined}>
      <Workspace testId="academy-reader" label={copyText('moreroutes.academy')} sideLabel={copyText('moreroutes.academy')} side={side}>
        <Pane
          level={1}
          title={copyText('moreroutes.academy')}
          sub={copyText('moreroutes.learn.practise.and.join.hosted.sessions')}
          tools={meta}
        />
        {outline ? (
          <PaneRow cols="calc(var(--app-sheet-w) * 0.62) minmax(0, 1fr)" fill>
            <div className="ln-outline">{outline}</div>
            {article}
          </PaneRow>
        ) : (
          article
        )}
      </Workspace>
    </div>
  );
}
