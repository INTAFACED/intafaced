import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { accountScreenCopy } from '../../account';

export function Panel({
  title,
  lead,
  children,
  id,
  framed = false,
}: {
  title: ReactNode;
  lead?: ReactNode;
  children: ReactNode;
  id?: string;
  framed?: boolean;
}) {
  const heading = useId();
  const body = (
    <>
      <h3 id={heading}>{title}</h3>
      {lead && <p className="lt-hint">{lead}</p>}
      {children}
    </>
  );
  return framed ? (
    <section className="lt-region lt-stack" aria-labelledby={heading} id={id}>
      {body}
    </section>
  ) : (
    <section className="lt-stack" aria-labelledby={heading} id={id}>
      {body}
    </section>
  );
}

export function DisabledAction({
  label,
  reason,
  tone = 'secondary',
}: {
  label: ReactNode;
  reason: ReactNode;
  tone?: 'primary' | 'secondary' | 'quiet';
}) {
  const id = useId();
  return (
    <div className="lt-stack">
      <div className="lt-actions">
        <Button tone={tone} disabled aria-describedby={id}>
          {label}
        </Button>
      </div>
      <p id={id} className="lt-hint">
        {reason}
      </p>
    </div>
  );
}

export function CopyValue({ value, label }: { value: string; label?: string }) {
  const { t } = accountScreenCopy.useCopy();
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
    } catch {
      setState('failed');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  }
  return (
    <>
      <Button tone="secondary" aria-label={label ?? t('Copy account ID')} onClick={() => void copy()}>
        {state === 'done' ? t('Copied') : t('Copy')}
      </Button>
      <span className="lt-sr" role="status">
        {state === 'done' ? t('Copied') : state === 'failed' ? t('Copy failed') : ''}
      </span>
    </>
  );
}
