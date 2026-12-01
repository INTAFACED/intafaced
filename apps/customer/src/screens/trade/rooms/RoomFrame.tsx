import type { ReactNode } from 'react';
import { TradeSubNav } from '../TradeSubNav';

/** The strip every trade room carries, so a pro trader moves between rooms without going back to the menu. */
export function ModeStrip() {
  return <TradeSubNav />;
}

/**
 * Page chrome for a trade room, drawn with the lit kit's room parts: the mode strip, the title row (the title, its
 * description and status chips, the room's actions), then the room. Dense, full width.
 */
export function RoomFrame({
  title,
  description,
  meta,
  actions,
  children,
}: {
  title: string;
  description?: string;
  /** Freshness and status chips shown under the title. */
  meta?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="w-full min-w-0 px-(--if-gutter) py-4">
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
    </div>
  );
}
