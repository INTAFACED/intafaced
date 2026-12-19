import { Button } from '@intafaced/ui/lit';
import { newsCopy } from './news-copy';
import { FeedNotice } from './FeedNotice';

export function SymbolNews({ id, symbol, onClose }: { id: string; symbol: string; onClose: () => void }) {
  const { t } = newsCopy.useCopy();
  return (
    <section id={id} className="symbol-news" aria-label={t('widgetTitle', { symbol })} data-testid="symbol-news" data-symbol={symbol}>
      <header className="symbol-news-head">
        <h2 className="symbol-news-title">{t('widgetTitle', { symbol })}</h2>
        <Button tone="quiet" size="sm" aria-expanded aria-controls={id} onClick={onClose}>
          {t('widgetClose')}
        </Button>
      </header>
      <FeedNotice text={t('newsNotice')} />
      <p className="lt-muted">{t('widgetEmpty', { symbol })}</p>
      <a className="lt-link" href="/trade/news">
        {t('widgetAll')}
      </a>
    </section>
  );
}
