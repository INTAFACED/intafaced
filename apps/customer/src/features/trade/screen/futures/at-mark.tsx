import type { ReactNode } from 'react';
import { useStreamedMarks } from '../../../../data';
import { dec, str, times } from '../../../../data/decimal';
import type { VenuePosition } from '../../venue-api';
import { signOf } from './history-tables';

export function atMark(position: VenuePosition, mark: string | null): VenuePosition {
  const [was, now, size, result] = [position.markPrice, mark, position.size, position.unrealisedPnl].map(dec);
  if (mark === null || was == null || now == null || size == null || result == null || was === now) return position;
  const moved = times(now - was, size);
  return { ...position, markPrice: mark, unrealisedPnl: str(position.side === 'long' ? result + moved : result - moved) };
}

export function useAtMarks(positions: readonly VenuePosition[]): readonly VenuePosition[] {
  const marks = useStreamedMarks(positions.map((one) => one.symbol));
  return positions.map((one, i) => atMark(one, marks[i] ?? null));
}

export function AtMark({
  position,
  signed = false,
  children,
}: {
  position: VenuePosition;
  signed?: boolean;
  children: (position: VenuePosition) => ReactNode;
}) {
  const [at = position] = useAtMarks([position]);
  return at === position ? (
    children(position)
  ) : (
    <span className="at-mark" {...(signed ? signOf(at.unrealisedPnl) : {})}>
      {children(at)}
    </span>
  );
}
