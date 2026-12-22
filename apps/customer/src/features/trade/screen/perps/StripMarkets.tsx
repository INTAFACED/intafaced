import { ChevronDown } from 'lucide-react';
import { Menu } from '@intafaced/ui/lit';
import { UNKNOWN, fmtPrice } from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { majorsFirst } from './markets-logic';
import { perpStripCopy } from './strip-copy';

export interface StripProps {
  market: VenueMarket;
  perps: readonly VenueMarket[];
  choose: (symbol: string) => void;
  layer: React.RefObject<HTMLElement | null>;
}

export function StripMarkets({ market, perps, choose, layer }: StripProps) {
  const { t } = perpStripCopy.useCopy();
  return (
    <Menu
      tone="bare"
      size="sm"
      align="start"
      className="pd-strip-markets"
      testId="perps-strip-markets"
      container={layer}
      look={{ list: 'cc-interval-menu', item: 'cc-interval-option' }}
      triggerLabel={t('Change market', { symbol: market.symbol })}
      label={
        <>
          <strong data-testid="perps-strip-symbol">{market.symbol}</strong>
          <ChevronDown aria-hidden="true" />
        </>
      }
      items={majorsFirst(perps).map((one) => ({
        key: one.symbol,
        label: one.symbol,
        hint: one.mark.known ? fmtPrice(one.mark.value, one.tickSize) : UNKNOWN,
        chosen: one.symbol === market.symbol,
        onSelect: () => choose(one.symbol),
      }))}
    />
  );
}
