import { accountStatusSchema } from '@intafaced/contracts/identity-account-status';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { accountStatusCopy as copy } from './account-status-copy';
import { callAs } from '../../shared/api';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';

export function TradingHoldReason() {
  const { api, userId } = useSession();
  const { Copy } = copy.useCopy();
  const { resource } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_ACCOUNT_STATUS_MINE, undefined, accountStatusSchema, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `trading-hold-reason:${userId}`,
  );
  if (resource.status !== 'ready' || !resource.data) return null;
  const owner = resource.data.restrictions.find((r) => r.kind === 'trading_restricted')?.owner;
  if (!owner?.text) return null;
  return (
    <p data-testid="trading-hold-reason">
      {owner.text} {owner.guidance && <Copy k="ownerNext" params={{ guidance: owner.guidance }} />}
    </p>
  );
}
