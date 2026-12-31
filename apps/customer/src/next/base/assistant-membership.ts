import { cmp } from './dec.ts';
import type { Live } from '../plug.ts';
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
interface Reader {
  page(code: string): Live<Page>;
}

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

/** Open only the owner's existing checkout. A changed, unavailable or late offer can never become a direct transfer. */
export async function membership(more: Pick<More, 'part'> | undefined, p: Payment): Promise<string | null> {
  if (!p.membership || !more) return null;
  const code = p.membership.code;
  if (!/^[A-Za-z0-9_-]{12,40}$/.test(code)) return null;
  try {
    const room = (await more.part('get-paid')) as Reader;
    const page = room.page(code);
    return await new Promise<string | null>((resolve) => {
      let off: (() => void) | undefined,
        finished = false;
      function finish(value: string | null) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        off?.();
        resolve(value);
      }
      const timer = setTimeout(() => finish(null), 6000);
      function look() {
        try {
          const result = page.read();
          if (result.is === 'loading') return;
          finish(result.is === 'known' && sameMembership(p, result.value) ? 'get-paid/buy-' + code : null);
        } catch {
          finish(null);
        }
      }
      off = page.watch(look);
      if (finished) off();
      else look();
    });
  } catch {
    return null;
  }
}
