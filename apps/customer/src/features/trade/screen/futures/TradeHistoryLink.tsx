import { useAppProduct } from '@intafaced/ui/product';
import { TRADE_HISTORY_HREF } from '../../../../shared/trade-history';
import { perpsCopy } from '../perps/copy';

export function TradeHistoryLink({ words }: { words: string }) {
  const { t } = perpsCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  return (
    <>
      <a className="lt-link" data-testid="trade-history-link" href={TRADE_HISTORY_HREF}>
        {desktop ? t('Trade history') : words}
      </a>
      {desktop ? <> {t('Export there')}</> : null}
    </>
  );
}
