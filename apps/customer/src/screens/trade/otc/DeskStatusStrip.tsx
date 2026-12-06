import { CircleCheck, CircleSlash } from 'lucide-react';
import type { ReactNode } from 'react';
import type { DeskStatus } from '../rooms/api';
import { roomWords } from '../rooms/refusals';
import { Refusal } from '../rooms/RoomNotices';
import { Button, Tag } from '@intafaced/ui/lit';
import { Skeleton } from '@intafaced/ui/lit/templates';
import type { Loadable } from '../rooms/ui';
import { otcCopy } from './copy';

function Item({ label, on, onWord, offWord, why }: { label: string; on: boolean; onWord: string; offWord: string; why: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="lt-note flex items-center gap-2">
        {label}
        <Tag tone={on ? 'accent' : 'warn'} className="inline-flex items-center gap-1">
          {on ? <CircleCheck size={12} aria-hidden="true" /> : <CircleSlash size={12} aria-hidden="true" />}
          {on ? onWord : offWord}
        </Tag>
      </div>
      <p className="lt-label m-0 max-w-[48ch]">{why}</p>
    </div>
  );
}

/** Before anything is typed: is the desk open to me, who prices, and is the mid price feed wired. */
export function DeskStatusStrip({ desk }: { desk: Loadable<DeskStatus> }) {
  const { t } = otcCopy.useCopy();
  if (desk.status === 'loading') return <Skeleton shape="text" count={2} />;
  if (desk.status === 'refused') return <Refusal words={roomWords({ code: desk.code })} size="inline" />;
  if (desk.status === 'error')
    return (
      <div className="lt-note flex items-center gap-3">
        {t('Desk status unreadable')}
        <Button size="sm" onClick={desk.retry}>
          {t('Try again')}
        </Button>
      </div>
    );
  if (desk.status === 'empty') return <p className="lt-hint">{t('Desk status empty')}</p>;
  const { published, makerRouting, midFeed, assets, minTier } = desk.data;
  const level = minTier === 'basic' || minTier === 'full' || minTier === 'institutional' ? minTier : null;
  return (
    <section
      aria-label={t('Desk status')}
      className="lt-panel"
      style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 'var(--lit-gap-section)' }}
    >
      <Item
        label={t('Desk')}
        on={published}
        onWord={t('Open')}
        offWord={t('Closed')}
        why={published ? t('Desk open reason') : t('Desk closed reason')}
      />
      <Item
        label={t('Maker routing')}
        on={makerRouting?.published === true}
        onWord={t('Routed')}
        offWord={t('Platform only')}
        why={makerRouting?.published ? t('Routing on') : t('Routing off')}
      />
      <Item
        label={t('Mid feed')}
        on={midFeed?.published === true}
        onWord={t('Wired')}
        offWord={t('Not wired')}
        why={midFeed?.published ? t('Mid feed on') : t('Mid feed off')}
      />
      <Item
        label={t('Verification level')}
        on={level != null}
        onWord={level ? t(`Level ${level}`) : ''}
        offWord={t('Not set')}
        why={level ? t('Level on reason') : t('Level off reason')}
      />
      <section aria-label={t('Assets on the desk')} className="flex min-w-0 flex-col gap-0.5">
        <div className="lt-hint">{t('Assets on the desk')}</div>
        {assets?.length ? (
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
            {assets.map((asset) => (
              <li key={asset}>
                <Tag tone="neutral">{asset}</Tag>
              </li>
            ))}
          </ul>
        ) : (
          <Tag tone="warn" className="inline-flex items-center gap-1">
            <CircleSlash size={12} aria-hidden="true" />
            {t('Not set')}
          </Tag>
        )}
        <p className="lt-label m-0 max-w-[48ch]">{assets?.length ? t('Assets on reason') : t('Assets off reason')}</p>
      </section>
    </section>
  );
}
