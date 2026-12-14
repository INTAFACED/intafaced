import { useId, useRef } from 'react';
import type { z } from 'zod';
import { membershipOfferSchema } from '@intafaced/contracts/identity-account-room';
import { IDENTITY_MEMBERSHIP_OFFER } from '@intafaced/contracts/identity-membership-procedures';
import { Lines, Note, Panel, PLine, Row, Rows } from '@intafaced/ui/app';
import type { ApiClient } from '../../shared/api';
import { useResource, type Resource } from '../../shared/resource';
import { useSession } from '../session';
import { Failure, Loading } from './app-parts';
import { membershipCopy as copy } from './membership-copy';

type MembershipOffer = z.infer<typeof membershipOfferSchema>;

function MembershipView({ offer }: { offer: MembershipOffer }) {
  const { t } = copy.useCopy();
  if (!offer.offered) {
    return (
      <div role="status" data-testid="membership" data-state="not-offered">
        <Note name={t('notOffered')} sub={t('notOfferedBody')} />
      </div>
    );
  }
  return (
    <div data-testid="membership" data-state="offered">
      <Lines lines={[{ label: t('yours'), value: t('noTier') }]} />
      <Rows label={t('title')}>
        {offer.tiers.map((row) => (
          <li key={row.id} data-tier={row.id}>
            <Row
              name={<strong lang="und">{row.name}</strong>}
              sub={
                <>
                  <span lang="und">{t('price', { price: row.price, asset: row.assetId, days: row.periodDays })}</span>
                  {row.perks.length === 0 ? (
                    <>
                      {' · '}
                      <span>{t('noPerks')}</span>
                    </>
                  ) : (
                    <ul className="app-inline" aria-label={t('perks')}>
                      {row.perks.map((perk, index) => (
                        <li key={`${index}:${perk}`} lang="und">
                          {perk}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              }
            />
          </li>
        ))}
      </Rows>
      <PLine ruled>{t('notForSale')}</PLine>
    </div>
  );
}

function MembershipBody({ resource, reload }: { resource: Resource<MembershipOffer>; reload: () => void }) {
  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  return <MembershipView offer={resource.data} />;
}

function MembershipRead({ api, userId }: { api: ApiClient; userId: string }) {
  const { t } = copy.useCopy();
  const heading = useId();
  const client = useRef({ api, version: 0 });
  if (client.current.api !== api) client.current = { api, version: client.current.version + 1 };
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_MEMBERSHIP_OFFER, undefined, { signal }),
    `account-membership:${userId}:${client.current.version}`,
  );
  return (
    <Panel title={t('title')} headingId={heading} id="membership">
      <PLine>{t('lead')}</PLine>
      <MembershipBody resource={resource} reload={reload} />
    </Panel>
  );
}

export function Membership() {
  const { api, userId } = useSession();
  return userId ? <MembershipRead api={api} userId={userId} /> : null;
}
