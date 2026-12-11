import type { ReactNode } from 'react';
import { TradeSubNav } from '../TradeSubNav';

function ModeStrip() {
  return <TradeSubNav />;
}

export function RoomFrame({
  title,
  description,
  meta,
  actions,
  children,
}: {
  title: string;
  description?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="lt-room">
      <ModeStrip />
      <header className="lt-title-row">
        <div className="lt-stack">
          <div>
            <h1 className="lt-title">{title}</h1>
            {description ? <p className="lt-description">{description}</p> : null}
          </div>
          {meta ? <div className="lt-toolbar">{meta}</div> : null}
        </div>
        {actions ? <div className="lt-room-action">{actions}</div> : null}
      </header>
      <div className="lt-body">{children}</div>
    </div>
  );
}
