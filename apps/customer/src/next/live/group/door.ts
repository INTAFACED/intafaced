/** How the page asks about trading groups. What it asks is answered by svc-trade, and nothing here signs or moves anything. */
import { groupInviteAnswerSchema, groupMembershipSchema, type GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import type { ApiClient, ApiResult } from '../../../shared/api';

export interface GroupDoor {
  invite(code: string): Promise<ApiResult<{ invite: GroupInvite | null }>>;
  mine(owner: string): Promise<ApiResult<{ group: GroupInvite | null }>>;
  /** The same words again change nothing. */
  join(owner: string, invite: GroupInvite): Promise<ApiResult<{ group: GroupInvite | null }>>;
  /** Ends this one and no other. The answer is the group they are in after it. */
  leave(owner: string, code: string): Promise<ApiResult<{ group: GroupInvite | null }>>;
}

export const groupDoor = (api: () => ApiClient): GroupDoor => ({
  invite: (code) => api().rest(`/venue/group-invites/${encodeURIComponent(code)}`, groupInviteAnswerSchema),
  mine: (owner) => api().rest('/venue/group', groupMembershipSchema, { query: { owner } }),
  join: (owner, { code, version, cost }) =>
    api().rest('/venue/group', groupMembershipSchema, { method: 'POST', body: { owner, code, version, cost } }),
  leave: (owner, code) => api().rest('/venue/group/leave', groupMembershipSchema, { method: 'POST', body: { owner, code } }),
});
