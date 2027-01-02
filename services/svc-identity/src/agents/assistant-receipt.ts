import { z } from 'zod';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { AssistantJob, AssistantProposal } from '@intafaced/contracts/identity-assistant-procedures';

type Draft = Extract<AssistantProposal, { tool: 'prepare_payment' }>;
const finalSend = z.object({
  id: z.uuid(),
  kind: z.literal('send'),
  state: z.literal('paid'),
  final: z.literal(true),
  amount: z.string().regex(/^\d{1,20}(?:\.\d{1,6})?$/),
  note: z.string(),
  from: z.object({ me: z.literal(true) }),
  to: z.object({ me: z.literal(false), handle: z.string().nullable(), handleThen: z.string().nullable() }),
});
/** Read the owner's own transfer. The payment id and amount alone don't identify the recipient or the purpose. */
export async function readReceipt(
  { id, draft, base, headers }: { id: string; draft: Draft; base: string | undefined; headers: Record<string, string> },
  send = fetch,
): Promise<NonNullable<AssistantJob['receipt']> | null> {
  if (!base || draft.membership || !Object.keys(headers).length) return null;
  try {
    const r = await send(new URL('/v1/payments/' + encodeURIComponent(id), base), {
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return null;
    const p = finalSend.parse(await r.json());
    if (
      p.id !== id ||
      (p.to.handleThen ?? p.to.handle)?.toLowerCase() !== draft.handle.toLowerCase() ||
      parseAmount(p.amount) !== parseAmount(draft.amount) ||
      p.note !== (draft.note ?? '')
    )
      return null;
    return { id, amount: draft.amount, asset: draft.asset, handle: draft.handle, verifiedAt: new Date().toISOString() };
  } catch {
    return null;
  }
}
