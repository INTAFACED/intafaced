import { Skeleton } from '@intafaced/ui/lit/templates';

export function RoomLoading({ label }: { label: string }) {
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
