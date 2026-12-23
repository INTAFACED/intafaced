import type { ReactNode } from 'react';
import { Key, Pane } from '@intafaced/ui/app';
import { uiCopy } from './ui-copy';

export function VerifyFirstPane({ code, children }: { code?: string; children?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  return (
    <div data-testid="failure" data-refusal="verify" data-code={code} role="status">
      <Pane
        flush
        title={t('verifyFirstTitle')}
        tools={
          <Key variant="lime" href="/verification">
            {t('verifyNow')}
          </Key>
        }
      >
        {children}
      </Pane>
    </div>
  );
}
