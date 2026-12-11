import { deskCopy } from './copy';
import { fmtAmount, fmtPct, fmtPrice } from './deps';
import type { DeskMarket } from './market';
import { placesOf } from './text';

export function MarketRulesList({ market }: { market: DeskMarket }) {
  const { t } = deskCopy.useCopy();
  const none = t('Rule not published');
  const amount = (value: string | null) => (value ? `${fmtAmount(value, { places: placesOf(market.lotSize) })} ${market.base}` : none);
  const rows: Array<[string, string]> = [
    [t('Price step'), `${fmtPrice(market.tickSize, market.tickSize)} ${market.quote}`],
    [t('Amount step'), amount(market.lotSize)],
    [t('Smallest amount'), amount(market.minAmount)],
    [t('Smallest order value'), market.minCost ? `${fmtAmount(market.minCost, { places: 8 })} ${market.quote}` : none],
    [t('Rule price band'), market.band ? t('Rule price band value', { pct: fmtPct(market.band, { signed: false, places: 0 }) }) : none],
    [t('Rule open orders'), market.openOrderCap ? t('Rule open orders value', { cap: market.openOrderCap }) : none],
  ];
  return (
    <>
      <dl className="lt-kv" aria-label={t('Market rules')}>
        {rows.map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <a className="lt-link" href="/rulebook">
        {t('Read the trading rulebook')}
      </a>
    </>
  );
}

export function TicketRules({ market }: { market: DeskMarket }) {
  const { t } = deskCopy.useCopy();
  return (
    <details data-testid="dk-rules" className="lt-stack-tight lt-tight">
      <summary className="lt-note">{t('Ticket rules', { pair: market.symbol })}</summary>
      <MarketRulesList market={market} />
    </details>
  );
}
