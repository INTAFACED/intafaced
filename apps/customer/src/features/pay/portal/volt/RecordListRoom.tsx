import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { RecordListTemplate, type RoomState } from '@intafaced/ui/lit/templates';
import { useMerchantAccess } from '../access/MerchantAccess';
import type { Need } from '../access/capabilities';
import { portalCopy } from '../copy';
import { refusalText, refusalTitle } from '../refusal';
import type { Account } from './SettingsRoom';
import { usePortalHeading } from './heading';

export type RecordListSlots = {
  filters?: ReactNode;
  export?: ReactNode;
  summary?: ReactNode;
  list?: ReactNode;
  detail?: ReactNode;
  tools?: ReactNode;
};

export function RecordListRoom({
  need,
  state,
  children,
}: {
  need?: Need;
  state?: RoomState;
  children: (account: Account) => RecordListSlots;
}) {
  const heading = usePortalHeading();
  const { t } = portalCopy.useCopy();
  const { access, merchant, reload, can } = useMerchantAccess();
  let roomState: RoomState = state ?? { kind: 'ready' };
  let slots: RecordListSlots = {};
  let retry: (() => void) | undefined;
  if (access.status === 'loading') roomState = { kind: 'loading' };
  else if (access.status === 'failed') {
    roomState = {
      kind: 'refused',
      refusal: {
        variant: access.failure.reason === 'uncertain' || access.failure.reason === 'unreachable' ? 'unreachable' : 'refused',
        title: refusalTitle(access.failure),
        body: refusalText(access.failure),
        reference: access.failure.requestId,
      },
    };
    if (access.failure.reason !== 'forbidden' && access.failure.reason !== 'uncertain') retry = reload;
  } else if (access.status === 'none')
    roomState = {
      kind: 'empty',
      title: t('noMerchantTitle'),
      body: t('noMerchantBody'),
      action: { label: t('startSetup'), href: '/pay/onboarding' },
    };
  else if (need && !can(need))
    roomState = { kind: 'empty', title: t('noRoleTitle'), body: need === 'owner' ? t('ownerOnlyBody') : t('noRoleBody') };
  else {
    const record = merchant.status === 'ready' && merchant.data?.id === access.merchantId ? merchant.data : null;
    slots = children({ merchantId: access.merchantId, role: access.role, record });
  }
  const action = retry ? (
    <Button tone="secondary" onClick={retry}>
      {t('tryAgain')}
    </Button>
  ) : heading.action ? (
    <div data-testid="plo-heading">{heading.action}</div>
  ) : undefined;
  return (
    <RecordListTemplate
      title={heading.title}
      description={heading.purpose}
      state={roomState}
      roomAction={action}
      mode="pro"
      filters={slots.filters}
      export={slots.export}
      summary={slots.summary}
      list={slots.list}
      detail={slots.detail}
      detailOnly={slots.list === undefined && slots.detail !== undefined}
      tools={slots.tools}
    />
  );
}
