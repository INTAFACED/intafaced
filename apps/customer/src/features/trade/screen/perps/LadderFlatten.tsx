import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import type { VenueMarket } from '../../venue-api';
import type { ChartLayers } from '../futures/desk-parts';
import { perpsChartCopy } from './chart-copy';
import { DeskIcon } from './desk-icons';
import { deskName } from '../../venue/desk-name';

export function LadderFlatten({
  market,
  layers,
  flatten,
  head = false,
}: {
  market: VenueMarket;
  layers: ChartLayers;
  flatten: NonNullable<ChartLayers['flatten']>;
  head?: boolean;
}) {
  const { t } = perpsChartCopy.useCopy();
  const [holding, setHolding] = useState(false);
  const symbol = market.symbol;
  const nothing = layers.positionUnread || (!layers.position && layers.openOrders === 0);
  const hold = () => {
    setHolding(true);
    flatten.hold();
  };
  const letGo = () => {
    if (!holding) return;
    setHolding(false);
    flatten.letGo();
  };
  const why = layers.positionUnread
    ? t('Flatten unread', { symbol: deskName(symbol) })
    : nothing
      ? t(head ? 'Nothing held' : 'Nothing to flatten', { symbol: deskName(symbol) })
      : t('Flatten market', { symbol: deskName(symbol) });
  return (
    <Button
      tone={head ? 'bare' : 'secondary'}
      size="sm"
      className={head ? 'xd-hold pdc-head-flatten' : 'xd-hold pdc-flatten'}
      data-testid={head ? 'perps-book-head-flatten' : 'perps-book-flatten'}
      data-desk-key="flatten"
      data-holding={holding || undefined}
      disabled={!layers.owner || nothing}
      aria-label={head ? why : t('Flatten market', { symbol: deskName(symbol) })}
      title={why}
      onPointerDown={hold}
      onPointerUp={letGo}
      onPointerLeave={letGo}
      onPointerCancel={letGo}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          hold();
        }
      }}
      onKeyUp={letGo}
      onBlur={letGo}
    >
      {head ? <DeskIcon name={nothing ? 'no-value' : 'flatten'} size={16} /> : t('Flatten')}
    </Button>
  );
}
