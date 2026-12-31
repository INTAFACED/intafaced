import { cmp } from './dec.ts';
import type { MembershipCheck } from '../plug/rooms/ai.ts';
import type { GetPaidPart } from '../plug/rooms/get-paid.ts';
import type { More } from '../plug/more.ts';
import type { AssistantProposal } from '../plug/person.ts';

type Payment = Extract<AssistantProposal, { tool: 'prepare_payment' }>;
/** Only public terms. No group message, door code, invitation, buyer or wallet goes back to a connector. */
interface Page {
  code: string;
  kind: string;
  practice: boolean;
  amount: string;
  every: string | null;
  freeDays: number;
  leader: { handle: string | null };
  group: { chat: string; ready: boolean } | null;
  shut: string | null;
  network: { coin: string };
}
type Reader = Pick<GetPaidPart, 'freshPage'>;

export function sameMembership(p: Payment, page: Page): boolean {
  const m = p.membership;
  return (
    !!m &&
    page.code === m.code &&
    page.kind === 'member' &&
    page.practice === true &&
    page.shut === null &&
    page.leader.handle?.toLowerCase() === p.handle.toLowerCase() &&
    page.group?.ready === true &&
    page.group.chat === m.chat &&
    page.every === m.every &&
    page.freeDays === m.freeDays &&
    page.network.coin === p.asset &&
    /^(0|[1-9]\d{0,19})(\.\d{1,6})?$/.test(page.amount) &&
    cmp(page.amount, p.amount) === 0
  );
}

const unread = { is: 'unread' } as const;

/** Wait for a new answer to this press. The checkout may still have the previous price in its display cache. */
export async function membershipCheck(more: Pick<More, 'part'> | undefined, p: Payment): Promise<MembershipCheck> {
  const code = p.membership?.code;
  if (!more || !code || !/^[A-Za-z0-9_-]{12,40}$/.test(code)) return unread;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = async (): Promise<MembershipCheck> => {
      const room = (await more.part('get-paid')) as Reader;
      const answer = await room.freshPage(code);
      if (!('done' in answer)) return unread;
      return sameMembership(p, answer.done) ? { is: 'ready', page: 'get-paid/buy-' + code + '..1' } : { is: 'changed' };
    };
    const timeout = new Promise<MembershipCheck>((resolve) => {
      timer = setTimeout(() => resolve(unread), 6000);
    });
    return await Promise.race([read(), timeout]);
  } catch {
    return unread;
  } finally {
    clearTimeout(timer);
  }
}

/** Open only the owner's matching checkout. An unavailable or changed offer never becomes a direct transfer. */
export async function membership(more: Pick<More, 'part'> | undefined, p: Payment): Promise<string | null> {
  const check = await membershipCheck(more, p);
  return check.is === 'ready' ? check.page : null;
}
