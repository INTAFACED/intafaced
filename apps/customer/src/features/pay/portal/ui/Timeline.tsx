import { DateTime } from './DateTime';
import { uiCopy } from './copy';

export type TimelineEvent = { at?: string; title: string; detail?: string };

export function Timeline({ items, label }: { items: readonly TimelineEvent[]; label: string }) {
  const { t } = uiCopy.useCopy();
  return (
    <ol className="pp-timeline" aria-label={label}>
      {items.map((item, i) => (
        <li key={`${item.at ?? 'unrecorded'}:${i}`}>
          <span className="pp-timeline-dot" aria-hidden="true" />
          <div>
            <strong>{item.title}</strong>
            {item.detail && <p className="lt-muted">{item.detail}</p>}
            <small className="lt-muted">{item.at ? <DateTime value={item.at} /> : t('timeNotRecorded')}</small>
          </div>
        </li>
      ))}
    </ol>
  );
}
