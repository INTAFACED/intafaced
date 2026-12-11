import { ButtonLink } from '@intafaced/ui/lit';
import { EmptyState } from '../../ui-kit';
import { navigate } from '../../../../app/location';
import { useWhenSet } from '../../../../shared/outside';
import { LayoutFrame } from '../home-layout/Frame';
import { chromeCopy } from './copy';

export function PortalNotFound() {
  const { t } = chromeCopy.useCopy();
  return (
    <LayoutFrame here="/pay/merchant" title={t('notFoundTitle')}>
      <EmptyState
        title={t('notFoundTitle')}
        action={
          <ButtonLink tone="primary" href="/pay/merchant">
            {t('notFoundAction')}
          </ButtonLink>
        }
      >
        {t('notFoundBody')}
      </EmptyState>
    </LayoutFrame>
  );
}

export function Redirect({ to }: { to: string }) {
  useWhenSet(to, (address) => navigate(address, true));
  return null;
}
