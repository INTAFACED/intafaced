/** How the page asks about trading groups. What it asks is answered by svc-trade, and nothing here signs or moves anything. */
import type { LedGroup } from '@intafaced/contracts/trade-group-page';
import { groupInviteAnswerSchema, groupMembershipSchema, type GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import type { ApiClient, ApiResult } from '../../../../shared/api';

export interface GroupDoor {
  invite(code: string): Promise<ApiResult<{ invite: GroupInvite | null }>>;
  mine(owner: string): Promise<ApiResult<{ group: GroupInvite | null; led?: readonly LedGroup[] | undefined }>>;
  /** The same words again change nothing. */
  join(owner: string, invite: GroupInvite): Promise<ApiResult<{ group: GroupInvite | null }>>;
  /** Ends this one and no other. The answer is the group they are in after it. */
  leave(owner: string, code: string): Promise<ApiResult<{ group: GroupInvite | null }>>;
}

export const groupDoor = (api: () => ApiClient): GroupDoor => ({
  invite: (code) => api().rest(`/groups/invites/${encodeURIComponent(code)}`, groupInviteAnswerSchema),
  mine: (owner) => api().rest('/groups/mine', groupMembershipSchema, { query: { owner } }),
  join: (owner, { code, version, cost }) =>
    api().rest('/groups/mine', groupMembershipSchema, { method: 'POST', body: { owner, code, version, cost } }),
  leave: (owner, code) => api().rest('/groups/leave', groupMembershipSchema, { method: 'POST', body: { owner, code } }),
});

/** One sentence for the door, where somebody makes their account before they join. */
export async function leads(api: ApiClient, code: string): Promise<string | null> {
  const said = await groupDoor(() => api).invite(code);
  const one = said.ok ? said.data.invite : null;
  return one && `${one.ledBy ?? 'A leader'} invites you to ${one.name}. You join after this.`;
}
