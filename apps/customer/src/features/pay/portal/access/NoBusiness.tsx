import { Children, isValidElement, useId, type ReactElement, type ReactNode } from 'react';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { FirstState } from '@intafaced/ui/lit/templates';
import { Store } from 'lucide-react';
import { chromeCopy } from '../chrome/copy';

const ONBOARDING_HREF = '/pay/onboarding';

export function NoBusiness({ children }: { children?: ReactNode }) {
  const { t } = chromeCopy.useCopy();
  return (
    <section className="pfo-nobiz">
      <FirstState
        level={2}
        icon={<Store size={24} />}
        title={t('noBusinessTitle')}
        body={t('noBusinessBody')}
        points={[t('noBusinessPointLinks'), t('noBusinessPointPayments'), t('noBusinessPointTeam')]}
      >
        <ButtonLink tone="primary" href={ONBOARDING_HREF}>
          {t('noBusinessStart')}
        </ButtonLink>
        {children}
      </FirstState>
    </section>
  );
}

export function DisabledAction({ action, reason }: { action: ReactNode; reason?: string }) {
  const { t } = chromeCopy.useCopy();
  const reasonId = useId();
  if (!isValidElement(action)) return null;
  const label = Children.toArray((action as ReactElement<{ children?: ReactNode }>).props.children);
  return (
    <div className="pfo-action-off">
      <Button tone="secondary" disabled aria-describedby={reasonId}>
        {label}
      </Button>
      <small id={reasonId}>{reason ?? t('noBusinessActionOff')}</small>
    </div>
  );
}
