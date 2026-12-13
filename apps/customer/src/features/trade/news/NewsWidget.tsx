import { useId, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { newsCopy } from './news-copy';
import { NewsNotice } from './NewsNotice';

export function NewsWidget({ symbol }: { symbol: string }) {
  const { t } = newsCopy.useCopy();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <>
      <Button tone="secondary" size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((now) => !now)}>
        {open ? t('widgetClose') : t('widgetOpen')}
      </Button>
      {open ? (
        <section id={panelId} className="news-widget" aria-label={t('widgetTitle', { symbol })} data-testid="cw-news" data-symbol={symbol}>
          <h2>{t('widgetTitle', { symbol })}</h2>
          <NewsNotice text={t('newsNotice')} />
          <p className="lt-muted">{t('widgetEmpty', { symbol })}</p>
          <a className="lt-link" href="/trade/news">
            {t('widgetAll')}
          </a>
        </section>
      ) : null}
    </>
  );
}
