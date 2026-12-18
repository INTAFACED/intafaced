import { Key, PageHead, RemoveChip } from '@intafaced/ui/app';
import { savePreferences, usePreferences } from '../../../shared/preferences';
import type { VenueUp } from '../../trade';
import { BackToActivity } from './ActivityFilters';
import { NO_FILTERS } from './activity-filter';
import { activityPageCopy } from './activity-page-copy';
import { assetFromSearch, fillFromSearch, viewHref, type View } from './activity-view';
import { moneyCopy } from './copy';
import { navigate } from './deps';
import { CopiedFees } from './CopiedFees';
import { SourceActivity } from './SourceActivity';
import { OrdersPanel, TradesPanel } from './TradeTabs';

const TITLE = { trades: 'Every trade', orders: 'Every order', sources: 'Where from' } as const;
const WORDS = { trades: 'Every trade words', orders: 'Every order words', sources: 'Where from words' } as const;

export function ActivityView({ view, search, status }: { view: View; search: string; status: VenueUp | null }) {
  const { t } = activityPageCopy.useCopy();
  const money = moneyCopy.useCopy();
  const { hideBalances } = usePreferences();
  const asset = view === 'trades' ? assetFromSearch(search) : null;
  return (
    <>
      <PageHead title={t(TITLE[view])} words={t(WORDS[view])} lede={t(WORDS[view])} />
      <BackToActivity />
      <div className="app-c12 app-stack app-stack--col" data-testid="money-card" data-view={view}>
        {hideBalances && view !== 'sources' ? (
          <Key variant="grey" onClick={() => savePreferences({ hideBalances: false })}>
            {money.t('Show balances')}
          </Key>
        ) : view === 'trades' ? (
          <>
            <section className="app-panel app-actview" aria-label={t('Every trade')}>
              {asset ? (
                <div className="app-filters app-actchosen" data-testid="money-chosen-filters">
                  <RemoveChip label={t('Remove {filter}', { filter: asset })} onRemove={() => navigate(viewHref('trades'))}>
                    {asset}
                  </RemoveChip>
                </div>
              ) : null}
              <TradesPanel asset={asset} fill={fillFromSearch(search)} />
            </section>
            <CopiedFees />
          </>
        ) : view === 'orders' ? (
          <section className="app-panel app-actview" aria-label={t('Every order')}>
            <OrdersPanel />
          </section>
        ) : status ? (
          <SourceActivity status={status} filters={NO_FILTERS} asset={null} hidden={hideBalances} />
        ) : null}
      </div>
    </>
  );
}
