import { useState } from 'react';
import { useTimeout } from '../../../shared/outside';
import { Button } from '@intafaced/ui/lit';
import { accountScreenCopy } from './copy';

/** Copies `value` to the clipboard and says so for two seconds. The value is shown by the caller, never changed here. */
export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = accountScreenCopy.useCopy();
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const [copies, setCopies] = useState(0);
  useTimeout(() => setState('idle'), copies > 0 ? 2000 : null, copies);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
    } catch {
      setState('failed');
    }
    setCopies((count) => count + 1);
  }
  return (
    <>
      <Button tone="secondary" size="sm" aria-label={label ?? t('Copy account ID')} onClick={() => void copy()}>
        {state === 'done' ? t('Copied') : t('Copy')}
      </Button>
      <span className="acct-sr" role="status">
        {state === 'done' ? t('Copied') : state === 'failed' ? t('Copy failed') : ''}
      </span>
    </>
  );
}
