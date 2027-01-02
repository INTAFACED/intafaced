/**
 * Free days are given once: to an account, to a wallet, and to whoever stands at the door of the group. Everything that opens the same rooms counts as one,
 * so nobody has them a second time by another link, another wallet or a purchase that they stopped.
 */
import type { Chat } from '@intafaced/get-paid-contract';
import type { Db } from './db.js';
import { oneAtATime } from './purse.js';
import type { MemberRow, OfferRow } from './rows.js';

type For = Pick<OfferRow, 'id' | 'group_id'>;
const scopeOf = ({ id, group_id }: For): string => group_id ?? id;
export const buyersOf = ({ user_id, wallet }: Pick<MemberRow, 'user_id' | 'wallet'>): readonly string[] => [
  ...(user_id === null ? [] : [`user:${user_id}`]),
  ...(wallet === null ? [] : [`wallet:${wallet}`]),
];
export const inChat = (chat: Chat, account: string): string => `${chat}:${account}`;

/** One of these has had them by another purchase. What nobody signed in the end, or what svc-money turned down, gave nobody anything. */
export async function hadFree(db: Db, offer: For, { who, but }: { who: readonly string[]; but?: string }): Promise<boolean> {
  if (who.length === 0) return false;
  const [had] = await db`
    SELECT 1 FROM free_used f WHERE f.scope = ${scopeOf(offer)} AND f.who IN ${db([...who])} AND f.member_id::text <> ${but ?? ''}
      AND EXISTS (SELECT 1 FROM payments p WHERE p.member_id = f.member_id AND p.kind = 'pay' AND p.signature IS NOT NULL) LIMIT 1`;
  return had !== undefined;
}
/** Takes them for this purchase. False: they were taken by another one. */
export async function takeFree(tx: Db, offer: For, { who, member }: { who: readonly string[]; member: string }): Promise<boolean> {
  await oneAtATime(tx, `free:${scopeOf(offer)}`);
  if (await hadFree(tx, offer, { who, but: member })) return false;
  for (const one of who)
    await tx`
      INSERT INTO free_used (scope, who, member_id) VALUES (${scopeOf(offer)}, ${one}, ${member})
      ON CONFLICT (scope, who) DO UPDATE SET member_id = excluded.member_id, at = now()`;
  return true;
}
