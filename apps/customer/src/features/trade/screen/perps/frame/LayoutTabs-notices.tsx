import { useState } from 'react';
import { DESK_LAYOUTS_HARD_MAX } from '@intafaced/contracts/desk-layouts-preferences';
import { Button } from '@intafaced/ui/lit';
import { typing } from '../../../../../shared/typing';
import { useEventListener, useTimeout } from '../../../../../shared/outside';
import { layoutsCopy, refusalKey } from '../../desk/saved-layouts-copy';
import { retriesByItself, useLayoutsDesk, type LayoutsNotice } from '../layouts-book';
import { layoutTabsCopy } from '../layouts-book-copy';
import { DeskIcon } from '../desk-icons';

export const UNDO_FOR_MS = 10_000;

const WORDS = {
  deleted: ['Deleted', 'Undo'],
  'deleted-elsewhere': ['Deleted elsewhere', 'Bring back'],
  replaced: ['Replaced', 'Keep both'],
} as const satisfies Record<Exclude<LayoutsNotice['kind'], 'full'>, readonly [string, string]>;

export function LayoutNotices({ blocked, unblock }: { blocked: boolean; unblock: () => void }) {
  const { t } = layoutTabsCopy.useCopy();
  const { t: l } = layoutsCopy.useCopy();
  const { book, notice, unkept, problem, hidden } = useLayoutsDesk();
  const [read, setRead] = useState(false);
  const deleted = notice?.kind === 'deleted';
  useTimeout(book.dismiss, deleted && !read ? UNDO_FOR_MS : null, notice);
  useEventListener<KeyboardEvent>(
    deleted && typeof window !== 'undefined' ? window : null,
    'keydown',
    (e) => {
      if (e.code !== 'KeyZ' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || !deleted) return;
      if (typing(e.target) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      book.bringBack(notice.id);
    },
    true,
  );
  const close = (what: () => void) => (
    <Button tone="bare" className="lt-notice-close" aria-label={t('Dismiss')} onClick={what}>
      <DeskIcon name="close" />
    </Button>
  );
  return (
    <div
      className="lt-notices"
      role="status"
      onPointerEnter={() => setRead(true)}
      onPointerLeave={() => setRead(false)}
      onFocus={() => setRead(true)}
      onBlur={() => setRead(false)}
    >
      {notice ? (
        <p className="lt-notice" data-testid="perps-layouts-notice" data-kind={notice.kind}>
          <span>
            {notice.kind === 'full' ? t('Full', { count: DESK_LAYOUTS_HARD_MAX }) : t(WORDS[notice.kind][0], { name: notice.name })}
          </span>
          {notice.kind === 'full' ? null : (
            <Button
              tone="quiet"
              size="sm"
              aria-keyshortcuts={deleted ? 'Control+Z Meta+Z' : undefined}
              onClick={() => book.bringBack(notice.id)}
              data-testid="perps-layouts-bring-back"
            >
              {t(WORDS[notice.kind][1])}
            </Button>
          )}
          {close(book.dismiss)}
        </p>
      ) : null}
      {blocked ? (
        <p className="lt-notice" data-testid="perps-window-blocked">
          <span>{t('Window blocked')}</span>
          {close(unblock)}
        </p>
      ) : null}
      {unkept ? (
        <p className="lt-notice" data-testid="perps-layouts-unkept">
          <span>{t('Not kept')}</span>
        </p>
      ) : null}
      {hidden > 0 ? (
        <p className="lt-notice" data-testid="perps-layouts-hidden" data-count={hidden}>
          <span>{t('Hidden', { count: hidden })}</span>
        </p>
      ) : null}
      {problem ? (
        <p className="lt-notice" data-testid="perps-layouts-problem">
          <span>
            {problem.kind === 'unread'
              ? t('Not read')
              : retriesByItself(problem)
                ? t('Not saved yet')
                : `${t('Not saved')} ${l(refusalKey(problem.code))}`}
          </span>
          <Button tone="quiet" size="sm" onClick={book.retry}>
            {t(retriesByItself(problem) ? 'Try now' : 'Try again')}
          </Button>
        </p>
      ) : null}
    </div>
  );
}
