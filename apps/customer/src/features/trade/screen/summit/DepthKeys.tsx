import { Minus, Plus } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { DecimalInput } from '@intafaced/ui/lit/templates';
import { fractionDigits } from '../../../../data/decimal';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { depthCopy } from './depth-copy';
import { deskName } from '../../venue/desk-name';

const typedSize = (size: string) => (/^\d+(\.\d+)?$/.test(size.trim()) ? parseAmount(size.trim()) : null);

export function DepthKeys({
  market,
  size,
  setSize,
  words,
  toTicket,
  children,
}: {
  market: VenueMarket;
  size: string;
  setSize: (next: string) => void;
  words: { buy: string; sell: string };
  toTicket: (side: 'buy' | 'sell') => void;
  children: React.ReactNode;
}) {
  const { t } = depthCopy.useCopy();
  const lot = parseAmount(market.lotSize);
  const typed = typedSize(size);
  const step = (by: bigint) => {
    const next = (typed ?? 0n) + by * lot;
    setSize(formatAmount(next < lot ? lot : next));
  };
  const base = deskName(market.baseAsset);
  const names =
    market.kind === 'spot'
      ? ({ buy: 'Ticket buy', sell: 'Ticket sell' } as const)
      : ({ buy: 'Ticket long', sell: 'Ticket short' } as const);
  const side = (pick: 'buy' | 'sell') => (
    <Button
      tone={pick === 'buy' ? 'up' : 'down'}
      size="sm"
      aria-label={t(names[pick], { symbol: deskName(market.symbol) })}
      data-testid={pick === 'buy' ? 'perps-book-long' : 'perps-book-short'}
      onClick={() => toTicket(pick)}
    >
      {words[pick]}
    </Button>
  );
  return (
    <div className="dp-keys" role="group" aria-label={t('Order size', { base })} data-testid="perps-book-sides">
      {side('buy')}
      <span className="dp-size" data-testid="perps-book-size">
        <Button
          tone="quiet"
          size="sm"
          aria-label={t('Less size', { base })}
          disabled={typed !== null && typed <= lot}
          onClick={() => step(-1n)}
        >
          <Minus aria-hidden="true" />
        </Button>
        <DecimalInput
          aria-label={t('Order size', { base })}
          value={size}
          onValueChange={setSize}
          precision={fractionDigits(market.lotSize) ?? 0}
          tick={market.lotSize}
          min={market.lotSize}
        />
        <Button tone="quiet" size="sm" aria-label={t('More size', { base })} onClick={() => step(1n)}>
          <Plus aria-hidden="true" />
        </Button>
      </span>
      {side('sell')}
      {children}
    </div>
  );
}
