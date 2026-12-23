import type { StepUpBegin } from '../account';

export function personSendStepUp(assetId: string, input: Record<string, unknown>): StepUpBegin {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '');
  const fields: Record<string, string> = {
    transferId: text('transferId'),
    fromSpaceId: text('fromSpaceId'),
    toUserId: text('toUserId'),
    assetId,
    amount: text('amount'),
    ...(text('note') ? { note: text('note') } : {}),
    ...(text('reference') ? { reference: text('reference') } : {}),
    ...(text('requestId') ? { requestId: text('requestId') } : {}),
  };
  return { scope: 'bank.step_up.transfers.toUser', purpose: 'transfers.toUser', target: fields.toUserId, amount: fields.amount, fields };
}
