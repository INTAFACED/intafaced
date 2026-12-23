import type { ReactNode } from 'react';
import { Key, Pane } from '@intafaced/ui/app';
import { uiCopy, verifyWords } from './ui-copy';
import type { VerifyRefusal } from './verify-first';

export function VerifyFirstPane({ failure, children }: { failure: VerifyRefusal; children?: ReactNode }) {
  const { t } = uiCopy.useCopy();
  const words = verifyWords(t, failure.messageCopy?.gap);
  return (
    <div data-testid="failure" data-refusal="verify" data-code={failure.code ?? undefined} role="status">
      <Pane
        flush
        title={words.title}
        sub={words.body}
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
