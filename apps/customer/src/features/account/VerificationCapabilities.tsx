import type { ReactNode } from 'react';
import { Icon, Panel, PLine, Row, Skel, StatusWord, type IconName } from '@intafaced/ui/app';
import { type KycCapability, type KycCapabilityState } from '@intafaced/contracts/identity-kyc-capabilities';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { verificationCapabilitiesCopy as copy } from './verification-capabilities-copy';
import { IDENTITY_KYC_CAPABILITIES_GET } from '@intafaced/contracts/identity-kyc-procedures';
import { Failure } from './app-parts';

const toneOf: Record<KycCapabilityState, 'done' | 'waiting' | 'plain'> = {
  unrequested: 'plain',
  pending: 'waiting',
  active: 'done',
  inactive: 'plain',
};
const iconOf: Record<KycCapability, IconName> = {
  custody_crypto: 'wallet',
  custody_fiat: 'bank',
  transfer_crypto: 'send',
  transfer_fiat: 'globe',
  trade_crypto: 'trade',
};

export function VerificationCapabilities({ recordsKey, lead, tail }: { recordsKey: string; lead?: ReactNode; tail?: ReactNode }) {
  const { api, userId } = useSession();
  const { t, Copy } = copy.useCopy();
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_CAPABILITIES_GET, undefined, { signal }),
    `verification-capabilities:${userId}:${recordsKey}`,
  );
  const body = () => {
    if (resource.status === 'loading') return <Skel rows={3} />;
    if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
    const { mapped, capabilities } = resource.data;
    return (
      <>
        {!mapped && (
          <PLine>
            <Copy k="unmapped" />
          </PLine>
        )}
        <ul className="app-rows" data-testid="verification__capabilities" data-mapped={mapped}>
          {lead}
          {capabilities.map((c) => (
            <li key={c.capability} data-testid="verification__capability" data-capability={c.capability} data-state={c.state}>
              <Row
                lead={<Icon name={iconOf[c.capability]} small />}
                name={t(c.capability)}
                sub={
                  c.state === 'inactive' ? (
                    <span data-testid="verification__capability-reason" data-reason={c.reasonCode ?? ''}>
                      {c.reasonText ? t('reason', { text: c.reasonText }) : t('inactiveHelp')}
                    </span>
                  ) : c.grantedAt ? (
                    t('grantedAt', { level: t(c.grantedAt) })
                  ) : (
                    t('notGranted')
                  )
                }
                trailing={<StatusWord tone={toneOf[c.state]}>{t(c.state)}</StatusWord>}
              />
            </li>
          ))}
          {tail}
        </ul>
      </>
    );
  };
  return (
    <Panel title={t('title')} headingId="verification-capabilities-title">
      {body()}
    </Panel>
  );
}
