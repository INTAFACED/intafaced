import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { PortalFailure } from '../components';
import type { ApiResult } from '../../../../shared/api';
import { NotLiveCard } from '../chrome/NotLiveCard';
import { reason, type ReasonKey } from '../chrome/copy';
import { mc } from './copy';
import { isStatementBusy } from './money-words';

export function MoneyFailure({ result, retry }: { result: Extract<ApiResult<unknown>, { ok: false }>; retry?: () => void }) {
  const { t } = mc.useCopy();
  if (!isStatementBusy(result)) return <PortalFailure result={result} retry={retry} />;
  return (
    <div data-testid="failure" className="lt-refusal" role="status">
      <h3>{t('stmBusyTitle')}</h3>
      <p>{t('rStatementBusy')}</p>
      {retry && (
        <Button tone="secondary" onClick={retry}>
          {t('stmBusyRetry')}
        </Button>
      )}
    </div>
  );
}

export { useTestMode } from './test-mode';

export function NamedBlocker({ title, why, needs, children }: { title: string; why: ReasonKey; needs: string; children?: ReactNode }) {
  return (
    <NotLiveCard reason={reason(why)} title={title} needs={needs}>
      {children}
    </NotLiveCard>
  );
}
