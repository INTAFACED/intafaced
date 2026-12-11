import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { FreshnessChip } from '@intafaced/ui/lit/templates';
import { roomCopy } from './copy';
import { roomRefusal } from './refusals';
import type { Failure } from './guard';
import type { Live } from './live';
import { isVerifyFirst } from '../../../../shared/api';
import { VerifyFirstNote } from '../../../../shared/verify-first';

export function RefusalNote({ failure, retry }: { failure: Failure; retry?: () => void }) {
  const { t } = roomCopy.useCopy();
  const words = roomRefusal(failure);
  if (isVerifyFirst(failure)) return <VerifyFirstNote code={failure.code} />;
  return (
    <div className="lt-refusal" role="alert" data-refusal="refused" data-tone="warn">
      <p className="lt-refusal-title">{words.title}</p>
      <p className="lt-refusal-body">{words.body}</p>
      {words.code ? <p className="lt-ref">{t('Reference {code}', { code: words.code })}</p> : null}
      {retry ? (
        <Button tone="secondary" onClick={retry}>
          {t('Try again')}
        </Button>
      ) : null}
    </div>
  );
}

export function Freshness({ live, staleAfterMs }: { live: Pick<Live<unknown>, 'asOf' | 'failure' | 'status'>; staleAfterMs: number }) {
  const { t } = roomCopy.useCopy();
  if (live.status === 'loading' || live.asOf === null)
    return (
      <FreshnessChip
        asOf={null}
        staleAfterMs={staleAfterMs}
        kind="unknown"
        reason={live.status === 'loading' ? t('Waiting for the first read') : t('Could not be read')}
      />
    );
  return (
    <FreshnessChip
      asOf={live.asOf}
      staleAfterMs={staleAfterMs}
      showAsOf
      reason={live.failure ? t('The last refresh failed; showing the previous read') : undefined}
    />
  );
}

export function InfoNote({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warn' }) {
  const look = tone === 'warn' ? 'lt-stale' : 'lt-hint';
  return (
    <p className={look} role="note" data-tone={tone}>
      <span>{children}</span>
    </p>
  );
}
