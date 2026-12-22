import type { ReactNode } from 'react';
import type { Candle } from '../../../../data/types';
import './drawings.css';
import { useSession } from '../../../session';
import { useChartPart } from '../../../../shared/chart-part';
import type { ChartHost } from '../chart-host';
import { DrawingToolbar } from './DrawingToolbar';
import { ObjectTree } from './ObjectTree';
import { isCursorTool } from './tools';
import { useDrawings, type AccountDrawings, type DrawingsApi, type DrawingsOptions, type KeptSnap } from './useDrawings';
import type { DrawingLimits } from './model';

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
  toolKeys,
  needsFrom,
  averagesNamed,
  children,
}: {
  host: ChartHost | null;
  bars: readonly Candle[];
  workbench: string;
  symbol: string;
  tickSize: string;
  limits: DrawingLimits;
  onIndicatorsSlot?: (slot: HTMLElement | null) => void;
  account?: AccountDrawings;
  snap?: KeptSnap;
  toolKeys?: DrawingsOptions['toolKeys'];
  needsFrom?: DrawingsOptions['needsFrom'];
  averagesNamed?: boolean;
  children?: (api: DrawingsApi) => ReactNode;
}) {
  const { userId } = useSession();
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
      toolKeys={toolKeys}
      needsFrom={needsFrom}
      averagesNamed={averagesNamed}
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
  toolKeys,
  needsFrom,
  averagesNamed,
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
  toolKeys?: DrawingsOptions['toolKeys'];
  needsFrom?: DrawingsOptions['needsFrom'];
  averagesNamed?: boolean;
  children?: (api: DrawingsApi) => ReactNode;
}) {
  const api = useDrawings(host, bars, { userId, workbench, symbol, tickSize, limits, account, snap, toolKeys, needsFrom, averagesNamed });
  const drawing = !isCursorTool(api.tool) || api.tool === 'eraser';
  useChartPart<ChartHost, ChartHost>(host, drawing, {
    draw: (now) => {
      now?.element.toggleAttribute('data-drawing', drawing);
      return now;
    },
    erase: (now) => now.element.removeAttribute('data-drawing'),
  });
  if (children) return <>{children(api)}</>;
  return (
    <div className="dw-layer">
      <DrawingToolbar api={api} />
      <ObjectTree api={api} onIndicatorsSlot={onIndicatorsSlot} />
    </div>
  );
}
