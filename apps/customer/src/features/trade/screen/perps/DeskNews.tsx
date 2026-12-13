import { Button } from '@intafaced/ui/lit';
import { DeskIcon } from './desk-icons';
import { markNewsSeen, useNewsUnseen } from './desk-news';
import { DESK_NEWS, deskNewsCopy } from './news-copy';
import { useLeaving } from './leaving';
import { usePopover } from './popover';
import { dayDate } from '../../../../shared/time';

const focusOnOpen = (el: HTMLElement | null) => el?.focus({ preventScroll: true });

export function DeskNews({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const { t } = deskNewsCopy.useCopy();
  const unseen = useNewsUnseen();
  const { id, key } = usePopover(open, () => setOpen(false));
  const leave = useLeaving(open || null, focusOnOpen);
  return (
    <div className="pd-news">
      <Button
        ref={key}
        tone="bare"
        className={unseen ? 'topbar-icon has-dot' : 'topbar-icon'}
        aria-label={unseen ? t('Key unseen') : t('Key')}
        title={t('Key')}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          if (!open) markNewsSeen();
          setOpen(!open);
        }}
        data-testid="perps-news-key"
      >
        <DeskIcon name="news" size={18} />
      </Button>
      {leave.shown ? (
        <div
          id={id}
          className="lo-panel lo-menu lo-news"
          role="dialog"
          aria-labelledby={`${id}-title`}
          tabIndex={-1}
          ref={leave.ref}
          {...leave.marks}
          data-testid="perps-news"
        >
          <h2 className="lo-news-title" id={`${id}-title`}>
            {t('Title')}
          </h2>
          <ol className="lo-news-list">
            {DESK_NEWS.map((entry) => (
              <li key={entry.id} className="lo-news-entry" data-testid={`perps-news-${entry.id}`}>
                <time className="lo-news-date" dateTime={entry.date}>
                  {dayDate(entry.date)}
                </time>
                <h3 className="lo-news-name">{t(`${entry.id} title`)}</h3>
                <p className="lo-news-body">{t(`${entry.id} body`)}</p>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}
