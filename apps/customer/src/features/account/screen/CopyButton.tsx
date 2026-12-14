import { useState } from 'react';
import { Key } from '@intafaced/ui/app';
import { useTimeout } from '../../../shared/outside';
import { accountScreenCopy } from './copy';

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
      <Key variant="line" aria-label={label ?? t('Copy account ID')} onClick={() => void copy()}>
        {state === 'done' ? t('Copied') : t('Copy')}
      </Key>
      <span className="app-sr" role="status">
        {state === 'done' ? t('Copied') : state === 'failed' ? t('Copy failed') : ''}
      </span>
    </>
  );
}
