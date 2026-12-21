import { useDayLines, withDayRange } from './day-lines';
import { MarketSpark, drawsSpark, venueSpark } from '../../../../shared/MarketSpark';
import { useContext } from 'react';
import { Key } from '@intafaced/ui/app';
import { TraceMarket } from '../../../../shared/trace';
import { dec, maxOf } from '../../../../data/decimal';
import { num } from '../../../../data/figures';
import { marketsCopy } from './copy';
import { baseName, isPerp, type Entry } from './select';
import { DESK_PATH, isHiddenPath } from './deps';

export function MarketMoves({ entries }: { entries: readonly Entry[] }) {
  const { t } = marketsCopy.useCopy();
  const current = useContext(TraceMarket);
  const moves = entries
    .flatMap((entry) => {
      const move = dec(entry.ticker?.changePct24h);
      return move === null || !entry.market.orderable ? [] : [{ entry, move }];
    })
    .sort((a, b) => (a.move === b.move ? 0 : a.move > b.move ? -1 : 1));
  const active = moves.length <= 18 ? moves : [...moves.slice(0, 9), ...moves.slice(-9)];
  const quotes = active.length ? [] : entries.filter((e) => e.ticker?.last != null).slice(0, 6);
  const { lines, days } = useDayLines(quotes);
  if (!active.length)
    return (
      <section className="trace-moves">
        <div>
          <div className="app-head" role="heading" aria-level={1}>
            {t('Market prices')}
          </div>
          <span>{t('No moves')}</span>
        </div>
        <div className="trace-quotes">
          {quotes.map((e) => {
            const { market, ticker } = withDayRange(e, days);
            const line = lines[market.symbol];
            return (
              <div key={market.symbol} className="trace-market-range">
                <strong>
                  {baseName(e)} {isPerp(e) ? t('Perp') : market.quote}
                </strong>
                <bdi>{num.marketPrice(market, ticker?.last)}</bdi>
                <div>{drawsSpark(line) ? <MarketSpark {...venueSpark(days[market.symbol])} points={line} trend="flat" /> : null}</div>
                <small>
                  {t('24h high / low')} {num.price(ticker?.high24h)} / {num.price(ticker?.low24h)}
                </small>
              </div>
            );
          })}
        </div>
      </section>
    );
  const max = maxOf(active.map(({ move }) => (move < 0n ? -move : move)));
  return (
    <section className="trace-moves" data-testid="mkt-board">
      <div>
        <div className="app-head" role="heading" aria-level={1}>
          {t('Market moves')}
        </div>
        <span>{t('Rising', { count: moves.filter((x) => x.move > 0n).length })}</span>
        <span>{t('Falling', { count: moves.filter((x) => x.move < 0n).length })}</span>
        <span>{t('Flat', { count: moves.filter((x) => x.move === 0n).length })}</span>
        <span>{t('Unavailable', { count: entries.filter((e) => e.market.orderable).length - moves.length })}</span>
        <span>{t('24h')}</span>
      </div>
      <div className="trace-bars">
        {active.map(({ entry, move }) => {
          const { market } = entry;
          const depth = String(max ? ((move < 0n ? -move : move) * 100n) / max : 0n);
          const perp = isPerp(entry);
          const label = baseName(entry);
          const metric = current && !current.hidden ? current.metrics(market.base) : null;
          const held = metric && dec(perp ? metric.leveraged : metric.spot);
          return (
            <Key
              key={market.symbol}
              data-held={held ? true : undefined}
              aria-label={
                held
                  ? label +
                    ' ' +
                    (perp ? t('Perp') : market.quote) +
                    ' ' +
                    num.percent(entry.ticker?.changePct24h) +
                    ' ' +
                    t('Your exposure')
                  : undefined
              }
              variant="quiet"
              aria-pressed={perp ? undefined : current?.asset === market.base}
              {...(perp
                ? { href: isHiddenPath(DESK_PATH) ? '/trade/positions' : DESK_PATH + '/' + encodeURIComponent(market.symbol) }
                : { onPress: () => current?.select(market.base) })}
              data-trend={move > 0n ? 'gain' : move < 0n ? 'loss' : 'flat'}
            >
              <span data-trend={move > 0n ? 'gain' : move < 0n ? 'loss' : 'flat'}>{num.percent(entry.ticker?.changePct24h)}</span>
              <svg
                data-trend={move > 0n ? 'gain' : move < 0n ? 'loss' : 'flat'}
                aria-hidden="true"
                viewBox="0 0 32 200"
                preserveAspectRatio="none"
              >
                <rect x="8" width="16" y={move < 0n ? '100' : String(100n - BigInt(depth))} height={depth} fill="currentColor" />
                <path d="M0 100H32" stroke="currentColor" />
              </svg>
              <strong>{label}</strong>
              <small>{perp ? t('Perp') : market.quote}</small>
            </Key>
          );
        })}
      </div>
      {current &&
        !current.hidden &&
        active.some(({ entry }) => {
          const m = current.metrics(entry.market.base);
          return !!dec(isPerp(entry) ? m.leveraged : m.spot);
        }) && <span className="trace-legend">{t('Your exposure')}</span>}
    </section>
  );
}
