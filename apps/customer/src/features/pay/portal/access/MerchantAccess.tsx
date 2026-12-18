import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { EmptyState } from '../../ui-kit';
import { useSession } from '../../../session';
import { useResource, type Resource } from '../../../../shared/resource';
import { useLifetime } from '../../../../shared/lifetime';
import { useWhenSet } from '../../../../shared/outside';
import { createPortalApi } from '../api';
import { PortalFailure, PortalLoading } from '../components';
import { portalCopy } from '../copy';
import type { MemberRole, MerchantRecord } from '../schemas';
import type { Need } from './capabilities';
import { allows, canOwnerWrite as ownerMayWrite, resolveAccess, type Access, type Ready } from './resolve';
import type { MyAccess } from './schemas';
import { NoBusiness } from './NoBusiness';
import { publishAccess } from './shared-access';
import { moneyReasonFor, type MoneyKind, type PayoutAct } from './money-step';
import { scopesOfAccessToken } from './session-scopes';
import { StepUpHost } from './step-up';

type TeamMe = { merchantId: string; userId: string; role: MemberRole };

export type MerchantAccessValue = {
  access: Access;
  merchant: Resource<MerchantRecord | null>;
  team: Resource<TeamMe>;
  reloadMerchant: () => void;
  reload: () => void;
  can: (need: Need) => boolean;
  canOwnerWrite: boolean;
  sessionScopes: ReadonlySet<string> | null;
  moneyReason: (kind: MoneyKind, act?: PayoutAct) => string | null;
};

const Context = createContext<MerchantAccessValue | null>(null);
export const MerchantAccessContext = Context;

export function MerchantAccessProvider({ children }: { children: ReactNode }) {
  const { api, userId, session } = useSession();
  const accessToken = session?.accessToken;
  const portal = useMemo(() => createPortalApi(api, userId), [api, userId]);
  const who = userId ?? 'anon';
  const myAccess = useResource<MyAccess>((s) => portal.myAccess(s), `portal:my-access:${who}`);
  const merchant = useResource((s) => portal.merchant(s), `portal:merchant:${who}`);
  const team = useResource((s) => portal.teamMe(s), `portal:team-me-shell:${who}`);
  const value = useMemo<MerchantAccessValue>(() => {
    const access = resolveAccess({ sessionUserId: userId, myAccess: myAccess.resource, merchant: merchant.resource, team: team.resource });
    const sessionScopes = scopesOfAccessToken(accessToken);
    return {
      access,
      merchant: merchant.resource,
      team: team.resource,
      reloadMerchant: merchant.reload,
      reload: () => {
        myAccess.reload();
        merchant.reload();
        team.reload();
      },
      can: (need) => allows(access, need),
      canOwnerWrite: ownerMayWrite(access),
      sessionScopes,
      moneyReason: (kind, act) => moneyReasonFor(kind, access, act),
    };
  }, [userId, accessToken, myAccess.resource, merchant.resource, team.resource, myAccess.reload, merchant.reload, team.reload]);
  useWhenSet(value, publishAccess);
  useLifetime(() => publishAccess(null));
  const merchantId = value.access.status === 'ready' ? value.access.merchantId : null;
  return (
    <Context.Provider value={value}>
      {children}
      <StepUpHost userId={userId} merchantId={merchantId} />
    </Context.Provider>
  );
}

export function useMerchantAccess(): MerchantAccessValue {
  const value = useContext(Context);
  if (!value) throw new Error('MerchantAccessProvider is required');
  return value;
}
export function useOptionalMerchantAccess(): MerchantAccessValue | null {
  return useContext(Context);
}

export function readyAccess(value: MerchantAccessValue | null): Ready | null {
  return value && value.access.status === 'ready' ? value.access : null;
}

export function Requires({ need, children }: { need: Need; children: ReactNode }) {
  const { t } = portalCopy.useCopy();
  const { access, can, reload } = useMerchantAccess();
  if (access.status === 'loading') return <PortalLoading rows={4} />;
  if (access.status === 'failed') return <PortalFailure result={access.failure} retry={reload} />;
  if (access.status === 'none') return <NoBusiness />;
  if (can(need)) return <>{children}</>;
  return <EmptyState title={t('noRoleTitle')}>{need === 'owner' ? t('ownerOnlyBody') : t('noRoleBody')}</EmptyState>;
}
