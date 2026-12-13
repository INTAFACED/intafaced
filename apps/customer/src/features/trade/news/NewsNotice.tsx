import { newsCopy } from './news-copy';
import './news.css';

export function NewsNotice({ text }: { text: string }) {
  const { t } = newsCopy.useCopy();
  return (
    <div className="news-notice" role="status">
      <strong>{t('noticeTitle')}</strong>
      <p>{text}</p>
      <p className="lt-muted">
        {t('code')}: <code>{t('feedCode')}</code>
      </p>
    </div>
  );
}
