import { useId, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useMarksOldSince } from '../../../../data';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';
import { perpStripCopy } from './strip-copy';

export function usePricesStopped(): string | null {
  const { t } = perpStripCopy.useCopy();
  const { timeZone } = usePreferences();
  const since = useMarksOldSince();
  return since === null ? null : t('Prices stopped', { time: clockTime(since, timeZone, { seconds: true }) });
}

export function StripStatus({ said, detail, children }: { said: string; detail: string; children?: ReactNode }) {
  const { t } = perpStripCopy.useCopy();
  const id = useId();
  return (
    <>
      <Button tone="bare" className="sm-status-said" popoverTarget={id} aria-describedby={id}>
        <span className="sm-status-words">{said}</span>
        <span className="sm-status-short" aria-hidden="true">
          {t('Status')}
        </span>
      </Button>
      {children}
      <p id={id} popover="auto" className="sm-status-detail">
        {detail}
      </p>
    </>
  );
}
