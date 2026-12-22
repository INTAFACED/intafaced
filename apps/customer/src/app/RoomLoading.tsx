import { Skeleton } from '@intafaced/ui/lit/templates';
import { useProduct } from '../shared/product';
import { DesktopLoading, WayInLoading } from './products/desktop/desktop-loading';

const WITH_RAIL = /^\/(home|coin|trade)(\/|$)/;
const WAY_IN = /^\/(login|findPwd|completePasswordReset|confirm-email)(\/|$)/;

export function RoomLoading({ label, path }: { label: string; path?: string }) {
  const desktop = useProduct() === 'desktop';
  if (desktop && path !== undefined && WAY_IN.test(path)) return <WayInLoading label={label} />;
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
