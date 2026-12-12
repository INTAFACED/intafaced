import { accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { Failure, Loading } from './kit-parts';
import { RestrictionList } from './AccountStatus';
import { accountStatusCopy as copy } from './account-status-copy';
import { callAs } from '../../shared/api';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';

export function VerificationRestrictions({ recordsKey }: { recordsKey: string }) {
  const { api, userId } = useSession();
  const { Copy } = copy.useCopy();
  const { resource, reload } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_ACCOUNT_STATUS_MINE, undefined, accountStatusSchema, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `verification-restrictions:${userId}:${recordsKey}`,
  );
  const body = () => {
    if (resource.status === 'loading') return <Loading />;
    if (resource.status === 'failed')
      return resource.failure.code === 'identity.delegated_refused' ? (
        <p>
          <Copy k="delegated" />
        </p>
      ) : (
        <Failure result={resource.failure} retry={reload} />
      );
    if (!resource.data) return null;
    const others = resource.data.restrictions.filter((r) => r.kind !== 'capability_off');
    const switchedOff = others.length < resource.data.restrictions.length;
    return (
      <>
        {others.length > 0 ? (
          <RestrictionList restrictions={others} />
        ) : (
          !switchedOff && (
            <p data-testid="verification__restrictions-none">
              <Copy k="noRestrictions" />
            </p>
          )
        )}
        {switchedOff && (
          <p data-testid="verification__restrictions-capabilities">
            <Copy k="capabilitiesAbove" />
          </p>
        )}
      </>
    );
  };
  return (
    <section className="lt-stack" aria-labelledby="verification-restrictions-title" data-testid="verification__restrictions">
      <h2 id="verification-restrictions-title">
        <Copy k="restrictionsOnAccount" />
      </h2>
      {body()}
      <p>
        <a href="/uc/account#account-status">
          <Copy k="seeStatus" />
        </a>
      </p>
    </section>
  );
}

export function VerificationCapabilityRefused({ recordsKey }: { recordsKey: string }) {
  const { api, userId } = useSession();
  const { Copy } = copy.useCopy();
  const { resource, reload } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_ACCOUNT_STATUS_MINE, undefined, accountStatusSchema, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `verification-capability-refused:${userId}:${recordsKey}`,
  );
  const body = () => {
    if (resource.status === 'loading') return <Loading />;
    if (resource.status === 'failed')
      return resource.failure.code === 'identity.delegated_refused' ? (
        <p>
          <Copy k="delegated" />
        </p>
      ) : (
        <Failure result={resource.failure} retry={reload} />
      );
    const stops = (resource.data?.restrictions ?? []).filter((r) => r.kind === 'capability_off' && r.blocks.length > 0);
    return stops.length > 0 ? (
      <>
        <p id="verification-capability-refused-list">
          <Copy k="capabilityRefusedList" />
        </p>
        <RestrictionList restrictions={stops} labelledBy="verification-capability-refused-list" />
      </>
    ) : (
      <p>
        <Copy k="capabilitiesAbove" />
      </p>
    );
  };
  return (
    <div data-testid="verification__capability-refused" data-code="kyc.capability_inactive">
      <p>
        <Copy k="capabilityRefused" />
      </p>
      {body()}
    </div>
  );
}
