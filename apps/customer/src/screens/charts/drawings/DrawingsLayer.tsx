import type { ReactNode } from 'react';
import type { Candle } from '../../../data/types';
import './drawings.css';
import { useSession } from '../../../features/session/session';
import type { ChartHost } from '../chart-host';
import { DrawingToolbar } from './DrawingToolbar';
import { ObjectTree } from './ObjectTree';
import { useDrawings, type AccountDrawings, type DrawingsApi, type KeptSnap } from './useDrawings';
import type { DrawingLimits } from './model';

/**
 * The drawing tools as a chart add-on: the workbench hands it the host and the bars the chart draws, and it renders the
 * toolbar and the object tree beside the chart. `limits` are the owner's values (blank refuses).
 */
export function DrawingsLayer({
  host,
  bars,
  workbench,
  symbol,
  tickSize,
  limits,
  onIndicatorsSlot,
  account,
  snap,
  children,
}: {
  host: ChartHost | null;
  bars: readonly Candle[];
  workbench: string;
  symbol: string;
  tickSize: string;
  limits: DrawingLimits;
  /** Receives the object tree's indicator slot, where the chart's studies list themselves. */
  onIndicatorsSlot?: (slot: HTMLElement | null) => void;
  /** Kept with the account instead of on this device (the perp desk). */
  account?: AccountDrawings;
  snap?: KeptSnap;
  /** Draws the tools its own way (the perp desk's drawing menu) in place of the toolbar and the object tree. */
  children?: (api: DrawingsApi) => ReactNode;
}) {
  const { userId } = useSession();
  // Keyed by the person as well as the workbench: a sign-in change remounts the tools, so one person's drawings are never
  // written under another's key, even when the workbench itself does not change.
  return (
    <DrawingsTools
      key={`${userId ?? 'guest'}:${workbench}`}
      host={host}
      bars={bars}
      workbench={workbench}
      userId={userId}
      symbol={symbol}
      tickSize={tickSize}
      limits={limits}
      onIndicatorsSlot={onIndicatorsSlot}
      account={account}
      snap={snap}
    >
      {children}
    </DrawingsTools>
  );
}

function DrawingsTools({
  host,
  bars,
  workbench,
  userId,
  symbol,
  tickSize,
  limits,
  onIndicatorsSlot,
  account,
  snap,
  children,
}: {
  host: ChartHost | null;
  bars: readonly Candle[];
  workbench: string;
  userId: string | null;
  symbol: string;
  tickSize: string;
  limits: DrawingLimits;
  onIndicatorsSlot?: (slot: HTMLElement | null) => void;
  account?: AccountDrawings;
  snap?: KeptSnap;
  children?: (api: DrawingsApi) => ReactNode;
}) {
  const api = useDrawings(host, bars, { userId, workbench, symbol, tickSize, limits, account, snap });
  if (children) return <>{children(api)}</>;
  return (
    <div className="dw-layer">
      <DrawingToolbar api={api} />
      <ObjectTree api={api} onIndicatorsSlot={onIndicatorsSlot} />
    </div>
  );
}
