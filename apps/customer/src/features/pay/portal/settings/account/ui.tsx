import type { ReactNode } from 'react';
import { Empty, LinkButton, NotLive } from '../../volt/parts';
import { accountCopy } from './copy';

export function Blocker({ reason, title, needs, children }: { reason: string; title?: string; needs?: string; children?: ReactNode }) {
  return (
    <NotLive reason={reason} title={title} needs={needs}>
      {children}
    </NotLive>
  );
}

export function OwnerSetsUp() {
  const { t } = accountCopy.useCopy();
  return <Empty title={t('ownerSetsUpTitle')}>{t('ownerSetsUpBody')}</Empty>;
}

export function TwoStepFirst() {
  const { t } = accountCopy.useCopy();
  return (
    <Empty
      title={t('twoStepFirstTitle')}
      action={
        <LinkButton href="/settings/security" tone="primary">
          {t('twoStepFirstAction')}
        </LinkButton>
      }
    >
      {t('twoStepFirstBody')}
    </Empty>
  );
}
