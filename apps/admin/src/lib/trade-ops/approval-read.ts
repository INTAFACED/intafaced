import 'server-only';
import type { ActionApproval } from '@intafaced/contracts';
import { edgeCall, trpcSpec, type TradeCtx } from './edge';
import { serviceCode } from './approvals';
import { parseApproval } from './approvals-parse';
import type { Outcome } from './outcome';

export async function readApproval(ctx: TradeCtx, approvalId: string): Promise<Outcome<ActionApproval>> {
  const o = await edgeCall(ctx, trpcSpec('identity', 'actionApproval.get', 'query', { approvalId }, parseApproval));
  if (o.kind !== 'refused') return o;
  const code = serviceCode(o.code, o.message);
  return code === o.code ? o : { ...o, code };
}
