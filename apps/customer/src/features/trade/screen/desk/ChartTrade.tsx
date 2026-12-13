import { memo, useId, useState } from 'react';
import { Button, fmtPrice, refusalCopy } from './deps';
import { flowCopy } from './order-flow-copy';
import { spreadOf, type FlowMarket } from './order-flow';
import { scaled, type Reference } from './order-math';
import { UNSUPPORTED_TYPES } from './tif';
import { Select } from '@intafaced/ui/lit';
import { TextField } from '@intafaced/ui/lit/templates';

export type ChartOrderType = 'market' | 'limit' | string;

export interface RefusedChartType {
  id: string;
  label: string;
  reason: string;
  code: string;
}

export interface ChartPick {
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  price: string;
  amount: string;
}

export function clickAmountOk(amount: string, lotSize: string): boolean {
  const value = scaled(amount.trim());
  const lot = scaled(lotSize);
  return value !== null && lot !== null && lot > 0n && value > 0n && value % lot === 0n;
}

interface Props {
  market: FlowMarket;
  reference: Reference | null;
  amount: string;
  onAmount: (amount: string) => void;
  onTrade: (pick: ChartPick) => void;
  refused?: readonly RefusedChartType[];
}

export const ChartTrade = memo(function ChartTrade({ market, reference, amount, onAmount, onTrade, refused }: Props) {
  const { t } = flowCopy.useCopy();
  const todays = (): RefusedChartType[] => {
    const words = refusalCopy('trade.order_type_unsupported');
    return UNSUPPORTED_TYPES.map((kind) => ({
      id: kind,
      label: t('Type trailing'),
      reason: `${words.title}. ${words.body}`,
      code: 'trade.order_type_unsupported',
    }));
  };
  const refusedTypes = refused ?? todays();
  const id = useId();
  const [type, setType] = useState<ChartOrderType>('market');
  const [note, setNote] = useState<{ tone: 'bad'; text: string; code?: string } | null>(null);
  const bid = reference?.bestBid ?? null;
  const ask = reference?.bestAsk ?? null;
  const spread = spreadOf(bid, ask);
  const spreadId = `${id}-spread`;

  const press = (side: 'buy' | 'sell') => {
    setNote(null);
    if (type !== 'market' && type !== 'limit') {
      const why = refusedTypes.find((kind) => kind.id === type);
      if (why) setNote({ tone: 'bad', text: why.reason, code: why.code });
      return;
    }
    if (amount.trim() === '') return setNote({ tone: 'bad', text: t('Click amount first') });
    if (!clickAmountOk(amount, market.lotSize)) return setNote({ tone: 'bad', text: t('Click amount invalid', { lot: market.lotSize }) });
    const touch = side === 'buy' ? ask : bid;
    if (type === 'limit' && touch === null) return;
    onTrade({ side, type, price: type === 'limit' ? (touch ?? '') : '', amount: amount.trim() });
  };

  return (
    <div className="lt-row" role="group" aria-label={t('Trade from the chart')} data-testid="of-chart-trade">
      <Button
        tone="down"
        size="sm"
        data-testid="of-chart-sell"
        data-price={bid ?? ''}
        aria-describedby={spreadId}
        disabled={!market.open || bid === null}
        onClick={() => press('sell')}
      >
        {t('Chart sell', { price: bid === null ? t('Chart no price') : fmtPrice(bid, market.tickSize) })}
      </Button>
      <span id={spreadId} className="lt-num lt-note" data-testid="of-chart-spread" data-spread={spread ?? ''}>
        {spread === null ? t('Spread none') : t('Spread', { spread: fmtPrice(spread, market.tickSize) })}
      </span>
      <Button
        tone="up"
        size="sm"
        data-testid="of-chart-buy"
        data-price={ask ?? ''}
        aria-describedby={spreadId}
        disabled={!market.open || ask === null}
        onClick={() => press('buy')}
      >
        {t('Chart buy', { price: ask === null ? t('Chart no price') : fmtPrice(ask, market.tickSize) })}
      </Button>
      <Select
        label={t('Order type')}
        value={type}
        options={[
          { value: 'market', label: t('Type market') },
          { value: 'limit', label: t('Type limit') },
          ...refusedTypes.map((kind) => ({ value: kind.id, label: kind.label })),
        ]}
        onChange={(value) => {
          setType(value as ChartOrderType);
          setNote(null);
        }}
      />
      <TextField
        label={t('Click amount', { asset: market.base })}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={amount}
        onChange={(value) => {
          onAmount(value);
          setNote(null);
        }}
      />
      {note ? (
        <p className="lt-note lt-note-bad" role="status" data-testid="of-chart-note" data-tone={note.tone} data-code={note.code}>
          {note.text}
        </p>
      ) : null}
    </div>
  );
});
