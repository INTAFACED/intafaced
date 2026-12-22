import type { ComponentProps, KeyboardEvent } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useOnDesk } from '../screen/summit/on-desk';
import type { ReviewPhase } from './use-send-review';
import { venueCopy } from './venue-copy';

export const aHeldKeyPressesNothing = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault();
};

export function ConfirmKey({
  phase,
  words,
  about = 'order',
  ...key
}: Omit<ComponentProps<typeof Button>, 'children'> & { phase: ReviewPhase; words: string; about?: 'order' | 'change' }) {
  const { t } = venueCopy.useCopy();
  if (!useOnDesk())
    return (
      <Button tone="primary" {...key}>
        {words}
      </Button>
    );
  const order = about === 'order';
  const says = {
    waits: words,
    ready: words,
    updating: t(order ? 'Key updating quote' : 'Key updating'),
    checking: t(order ? 'Key checking order' : 'Key checking'),
    sending: t('Key sending'),
  } satisfies Record<ReviewPhase, string>;
  const pressed = phase === 'checking' || phase === 'sending';
  return (
    <>
      <Button tone="primary" onKeyDown={aHeldKeyPressesNothing} {...key} data-confirm={phase} data-room={Object.values(says).join('\n')}>
        {says[phase]}
      </Button>
      <span className="lt-sr" aria-live="polite">
        {pressed ? says[phase] : ''}
      </span>
    </>
  );
}

export function Changed({ was, now }: { was: string | null | undefined; now: string }) {
  const { t } = venueCopy.useCopy();
  if (was === null || was === undefined || was === now) return now;
  return (
    <>
      <span className="lt-sr">{t('Was before')} </span>
      <s className="sm-was">{was}</s> <span className="lt-sr">{t('Is now')} </span>
      {now}
    </>
  );
}
