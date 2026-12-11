import { useId } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@intafaced/ui/lit';
import { FreshnessChip, ListSelect } from '@intafaced/ui/lit/templates';
import { Badge } from './kit';
import { roomCopy } from './copy';
import type { WriteGuard } from './guard';
import type { Live } from './live';
import { isDevBuild } from '../../../../app/feature-registry';
import { isTestBuild } from '../../../../shared/test-build';
import { TradeSubNav } from '../TradeSubNav';
import './copybots.css';

export function ModeNav() {
  return <TradeSubNav />;
}

export function Freshness({ live, staleAfterMs }: { live: Pick<Live<unknown>, 'asOf' | 'failure' | 'status'>; staleAfterMs: number }) {
  const { t } = roomCopy.useCopy();
  if (live.status === 'loading')
    return <FreshnessChip asOf={null} staleAfterMs={staleAfterMs} kind="unknown" reason={t('Waiting for the first read')} />;
  if (live.asOf === null) {
    return <FreshnessChip asOf={null} staleAfterMs={staleAfterMs} kind="unknown" reason={t('Could not be read')} />;
  }
  return (
    <FreshnessChip
      asOf={live.asOf}
      staleAfterMs={staleAfterMs}
      showAsOf
      reason={live.failure ? t('The last refresh failed; showing the previous read') : undefined}
    />
  );
}

export function AccountBadge({ paper }: { paper: boolean }) {
  const { t } = roomCopy.useCopy();
  if (isDevBuild() || isTestBuild(globalThis.document)) return <Badge tone="warn">{t('TEST account: no real money')}</Badge>;
  return paper ? <Badge tone="warn">{t('Paper: no money moves')}</Badge> : <Badge tone="neutral">{t('Live account: real orders')}</Badge>;
}

export { InfoNote, RefusalNote } from './notes';

export function PendingBanner({
  guard,
  check,
  checking,
  verdict,
  onDismiss,
}: {
  guard: WriteGuard;
  check: () => void;
  checking: boolean;
  verdict: string | null;
  onDismiss: () => void;
}) {
  const { t } = roomCopy.useCopy();
  if (!guard.locked && !verdict) return null;
  if (!guard.locked)
    return (
      <div className="cb-note" role="status">
        <div>
          <p className="cb-note-title">{t('Checked')}</p>
          <p className="cb-note-body">{verdict}</p>
        </div>
        <Button size="sm" onClick={onDismiss}>
          {t('Dismiss')}
        </Button>
      </div>
    );
  return (
    <div className="cb-note" role="alert" data-tone="warn">
      <AlertTriangle size={16} aria-hidden="true" />
      <div>
        <p className="cb-note-title">{t('An earlier request has no confirmed result')}</p>
        <p className="cb-note-body">
          {guard.pending
            ? t('New actions stay locked until we know what happened to request {id}.', { id: guard.pending.id })
            : t('New actions stay locked until your browser can keep a request safe.')}
        </p>
        {verdict ? <p className="cb-note-body">{verdict}</p> : null}
      </div>
      {guard.pending ? (
        <Button size="sm" onClick={check} disabled={checking}>
          {checking ? t('Checking') : t('Check what happened')}
        </Button>
      ) : null}
    </div>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="lt-field">
      <span id={`${id}-label`}>{label}</span>
      <ListSelect
        labelledBy={`${id}-label`}
        options={options}
        value={value}
        onChange={onChange}
        placeholder={placeholder}
        disabled={disabled}
      />
    </div>
  );
}
