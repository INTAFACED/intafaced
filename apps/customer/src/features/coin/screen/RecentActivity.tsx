import { useMemo } from 'react';
import { Icon, Skel } from '@intafaced/ui/app';
import { coinCopy } from './copy';
import { byNewest, FILLS_PAGE, FillsTable, precisionOf, useDeskMarkets, useFills } from './deps';
import { Empty, Problem } from './parts';

const SHOWN = 5;

const partsOf = (symbol: string): string[] => symbol.replace('-', '/').split('/');

export function RecentActivity({ asset }: { asset: string }) {
  const { t } = coinCopy.useCopy();
  const fills = useFills(false);
  const markets = useDeskMarkets();
  const precision = useMemo(() => precisionOf(markets.status === 'ready' ? markets.data : []), [markets]);
  return (
    <section className="app-panel coin-recent" aria-labelledby="coin-recent-title" data-testid="recent">
      <div className="app-panel__head">
        <h2 className="app-head" id="coin-recent-title" data-testid="coin-h2">
          {t('Recent {asset} activity', { asset })}
        </h2>
        <a data-testid="coin-recent__all" className="app-link" href={`/money/activity?tab=trades&asset=${encodeURIComponent(asset)}`}>
          <span>{t('View all')}</span>
          <Icon name="chev" small />
        </a>
      </div>
      {fills.status === 'loading' || fills.status === 'empty' ? (
        <Skel rows={3} label={t('Recent {asset} activity', { asset })} />
      ) : fills.status === 'error' || fills.status === 'refused' ? (
        <Problem load={fills} title={t('Couldn’t load your trades')} />
      ) : (
        <Fills asset={asset} rows={fills.data} precision={precision} />
      )}
    </section>
  );
}

function Fills({
  asset,
  rows,
  precision,
}: {
  asset: string;
  rows: Extract<ReturnType<typeof useFills>, { status: 'ready' }>['data'];
  precision: ReturnType<typeof precisionOf>;
}) {
  const { t } = coinCopy.useCopy();
  const mine = byNewest(rows.filter((fill) => partsOf(fill.symbol).includes(asset))).slice(0, SHOWN);
  if (mine.length > 0) return <FillsTable rows={mine} precision={precision} layout="activity" />;
  if (rows.length >= FILLS_PAGE)
    return (
      <Empty
        testId="coin-recent__empty"
        name={t('No latest activity', { asset, count: FILLS_PAGE })}
        sub={t('No latest activity body', { asset })}
        action={{ label: t('View all'), href: `/money/activity?tab=all&asset=${encodeURIComponent(asset)}` }}
      />
    );
  return <Empty testId="coin-recent__empty" name={t('No activity yet', { asset })} sub={t('No activity body', { asset })} />;
}
