import { useRef } from 'react';
import { BrandMark, ChipGroup, Key } from '@intafaced/ui/app';
import { ActionMenu, Keys, MOD_KEY, type RowAction } from '../../../../app/search-menu';
import { navigate } from '../../../../app/location';
import { marketName, num } from '../../../../data';
import { UNKNOWN } from '../../../../data/format';
import { formatAmount } from '../../../../shared/money';
import { useNow } from '../../../../shared/outside';
import { AmountEntry } from '../sheet-parts';
import { coinNameOf, venueTradeCopy, type TradeCopy } from './copy';
import { Grey } from './figures';
import { Foot, Notices, useEntry, type FormParts, type OpenStep } from './forms';
import { cents, PAY, shownAmount, times, units } from './math';
import type { Trade } from './use-trade';

const CENT = 10n ** 16n;

export const canReviewCommand = (trade: Trade): boolean => trade.ready && trade.price !== null && trade.conversion.quote.state !== 'asking';

export function commandTitle(trade: Trade, t: TradeCopy): string {
  const coin = coinNameOf(trade.base, t) ?? marketName(trade.base);
  return t(trade.tab === 'sell' ? 'Sell {coin}' : 'Buy {coin}', { coin });
}

function costOf({ quote, typed, byCoin, getAbout, price }: Trade): bigint | null {
  const filled = quote?.fill.known ? units(quote.fill.amount) : null;
  const average = quote?.fill.known ? units(quote.fill.averagePrice) : null;
  if (filled !== null && average !== null) return times(filled, average);
  const coins = byCoin ? typed : units(getAbout);
  const each = units(price);
  return coins === null || each === null ? null : times(coins, each);
}

function ReadAgo({ at, t }: { at: string; t: TradeCopy }) {
  const now = useNow(1_000);
  const seconds = Math.max(0, Math.round((now - Date.parse(at)) / 1_000));
  return <Grey>{` · ${t('Read ago', { seconds: String(seconds) })}`}</Grey>;
}

export function useCommandForm(trade: Trade, open: OpenStep, onDeposit: () => void): FormParts {
  const { t } = venueTradeCopy.useCopy();
  const menu = useRef<HTMLDetailsElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const { base, pair, byCoin, typed, price, priceReadAt } = trade;
  const buying = trade.tab === 'buy';
  const coin = marketName(base);
  const unit = buying && !byCoin ? PAY : coin;
  const entry = useEntry({ trade, label: t('Amount'), unit, t, note: undefined });
  const filled = typed !== null && typed > 0n;
  const cost = filled && buying ? costOf(trade) : null;
  const paid = cost === null ? null : `${cents(formatAmount(cost))} ${PAY}`;
  const get = filled && price !== null && trade.getAbout !== null ? shownAmount(trade.getAbout, buying ? base : PAY) : null;
  const leaves = cost !== null && typed !== null && typed - cost >= CENT;
  const free = trade.free === null ? UNKNOWN : buying ? num.exactPrice(trade.free) : num.coin(trade.free);
  const lines = [
    byCoin
      ? { id: 'pay', label: t('You pay about'), value: paid ?? UNKNOWN, note: null }
      : {
          id: 'get',
          label: t('You get about'),
          value: get === null ? UNKNOWN : `${get} ${buying ? coin : PAY}`,
          note: get !== null && leaves && paid ? <Grey>{` · ${t('Costs about', { value: paid })}`}</Grey> : null,
        },
    {
      id: 'free',
      label: t(buying ? 'You can use in Spot' : 'You have in Spot'),
      value: `${free} ${buying ? PAY : coin}`,
      note: null,
    },
    {
      id: 'price',
      label: t('Price'),
      value: price === null ? t('No live price') : num.exactPrice(price),
      note: price !== null && priceReadAt ? <ReadAgo at={priceReadAt} t={t} /> : null,
    },
  ];
  const body = (
    <div className="finder-form" ref={field}>
      <span className="finder-form__label" aria-hidden="true">
        {t('Amount')}
      </span>
      <AmountEntry
        label={t('Amount')}
        hideLabel
        unit={unit}
        value={trade.amount}
        onChange={entry.type}
        onBlur={() => {
          if (trade.amount.endsWith('.')) trade.type(trade.amount.slice(0, -1));
        }}
        invalid={trade.short || trade.tooSmall}
        hint={entry.warn ? <span data-testid={trade.short ? 'cvt-short' : 'cvt-too-small'}>{entry.warn}</span> : undefined}
        hintRole={entry.warn ? 'alert' : undefined}
        note={entry.warn ? undefined : (entry.elsewhere ?? undefined)}
      />
      {buying ? (
        <>
          <span className="finder-form__label" aria-hidden="true">
            {t('Typed in')}
          </span>
          <ChipGroup
            label={t('Typed in')}
            chosen={byCoin ? 'coin' : 'cash'}
            onChoose={(next) => {
              if ((next === 'coin') !== byCoin) trade.setInCoin(next === 'coin');
            }}
            options={[
              { id: 'cash', label: PAY },
              { id: 'coin', label: coin },
            ]}
          />
        </>
      ) : null}
      <dl className="finder-form__facts">
        {lines.map((line) => (
          <div key={line.id} data-line={line.id}>
            <dt className="finder-form__label">{line.label}</dt>
            <dd className="app-num">
              {line.value}
              {line.note}
            </dd>
          </div>
        ))}
      </dl>
      <Notices trade={trade} t={t} onDesk={() => open('desk')} />
    </div>
  );
  const asking = trade.conversion.quote.state === 'asking';
  const actions: RowAction[] = [
    { key: 'half', label: t('Half'), icon: 'scale', run: () => trade.shareOf(2n) },
    { key: 'max', label: t('Max'), icon: 'layers', run: () => trade.shareOf(1n) },
    ...(buying
      ? [
          {
            key: 'unit',
            label: t('Enter in {unit}', { unit: byCoin ? PAY : coin }),
            icon: 'swap' as const,
            run: () => trade.setInCoin(!byCoin),
          },
          { key: 'deposit', label: t('Deposit asset', { asset: PAY }), icon: 'deposit' as const, run: onDeposit },
        ]
      : []),
    ...(pair
      ? [
          {
            key: 'desk',
            label: t('More order types on the desk'),
            icon: 'trade' as const,
            run: () => navigate(`/trade/spot/${encodeURIComponent(pair.symbol)}`),
          },
        ]
      : []),
  ];
  const title = commandTitle(trade, t);
  const foot = (
    <Foot trade={trade} t={t} onDeposit={onDeposit}>
      <div className="finder-foot">
        <div className="finder-capsule finder-capsule--name">
          <BrandMark size={18} title="" />
          {title}
        </div>
        <div className="finder-capsule finder-capsule--keys">
          <Key
            variant="quiet"
            aria-label={asking ? undefined : t(buying ? 'Review buy' : 'Review sell')}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            aria-busy={asking || undefined}
            disabled={!canReviewCommand(trade)}
            onClick={() => void trade.review()}
          >
            {asking ? t('Getting a price') : t('Review')} <Keys of={[MOD_KEY, '↵']} />
          </Key>
          <ActionMenu
            menu={menu}
            back={() => field.current?.querySelector('input')?.focus()}
            title={title}
            words={{ name: t('Actions'), narrow: t('Narrow this list'), none: t('No such action') }}
            actions={actions}
          />
        </div>
      </div>
    </Foot>
  );
  return { body, foot };
}
