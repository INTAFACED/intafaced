import { useAppProduct } from '@intafaced/ui/app';
import { Skeleton } from '@intafaced/ui/lit/templates';

const WITH_RAIL = /^\/(home|coin|trade|login|findPwd|completePasswordReset|confirm-email)(\/|$)/;
const ROWS = Array.from({ length: 14 }, (_, i) => i);
const SIDE_ROWS = Array.from({ length: 9 }, (_, i) => i);

export function RoomLoading({ label, path }: { label: string; path?: string }) {
  const desktop = useAppProduct() === 'desktop';
  if (desktop) return <DesktopLoading label={label} rail={path !== undefined && WITH_RAIL.test(path)} />;
  return (
    <div className="lt-room room-loading" role="status">
      <span className="room-loading__words">{label}…</span>
      <div className="room-loading__panels">
        <div className="room-loading__panel">
          <Skeleton shape="figure" />
          <Skeleton shape="chart" />
        </div>
        <Skeleton shape="rows" />
      </div>
      <Skeleton shape="grid" />
    </div>
  );
}

function DesktopLoading({ label, rail }: { label: string; rail: boolean }) {
  return (
    <div className="ws room-loading wy-load" data-side={rail || undefined} role="status" aria-busy="true">
      <div className="ws-main">
        <div className="wy-load__row">
          <div className="wy-load__pane">
            <div className="wy-load__head">
              <span className="wy-load__words">{label}…</span>
              <i />
            </div>
            <i className="wy-load__figure" />
            <i className="wy-load__chart" />
          </div>
          <div className="wy-load__pane">
            <div className="wy-load__head">
              <i />
            </div>
            {SIDE_ROWS.slice(0, 6).map((row) => (
              <i key={row} className="wy-load__pair" />
            ))}
          </div>
        </div>
        <div className="wy-load__strip">
          <i />
          <i />
          <i />
        </div>
        <div className="wy-load__table">
          <div className="wy-load__head">
            <i />
          </div>
          {ROWS.map((row) => (
            <i key={row} className="wy-load__line" />
          ))}
        </div>
      </div>
      {rail && (
        <div className="ws-side">
          <div className="wy-load__pane">
            <div className="wy-load__head">
              <i />
            </div>
            {SIDE_ROWS.map((row) => (
              <i key={row} className="wy-load__pair" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
