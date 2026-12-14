import { useState } from 'react';
import { Key, PLine } from '@intafaced/ui/app';
import type { ApiResult } from '../../shared/api';
import { defineCopy } from '../../shared/i18n';
import { useSession } from '../session';

const copy = defineCopy('account.subaccounts.use', {
  use: 'Use this sub-account',
  useTarget: 'Use sub-account {id}',
  using: 'In use in this tab',
  refused: 'This sub-account can’t be used now.',
  reference: 'Reference {code}',
});

export function SubaccountUse({ subAccountId }: { subAccountId: string }) {
  const { t } = copy.useCopy();
  const { session, enterSubAccount } = useSession();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  if (session?.subAccountId === subAccountId) return <PLine>{t('using')}</PLine>;
  async function use() {
    setBusy(true);
    setRefused(null);
    const result = await enterSubAccount(subAccountId);
    setBusy(false);
    if (!result.ok) setRefused(result);
  }
  return (
    <PLine>
      <Key
        variant="grey"
        aria-label={t('useTarget', { id: subAccountId })}
        disabled={busy || !session || Boolean(session.subAccountId)}
        onClick={() => void use()}
      >
        {t('use')}
      </Key>
      {refused && (
        <p role="alert">
          {t('refused')} <span lang="und">{refused.message}</span>{' '}
          {refused.code && <span lang="zxx">{t('reference', { code: refused.code })}</span>}
        </p>
      )}
    </PLine>
  );
}
