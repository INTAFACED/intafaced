import { newsCopy } from './news-copy';

/** The feed.news notice the rooms and the desk chart's news open with: its sentence and its allowlist code, in one status. */
export function FeedNotice({ text }: { text: string }) {
  const { t } = newsCopy.useCopy();
  return (
    <div className="lt-refusal" data-refusal="parked" role="status">
      <p className="lt-refusal-title">{t('noticeTitle')}</p>
      <p className="lt-refusal-body">{text}</p>
      <p className="lt-ref">
        {t('code')}: <code>{t('feedCode')}</code>
      </p>
    </div>
  );
}
