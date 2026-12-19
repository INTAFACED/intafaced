import type { ApiClient, ApiResult } from '../../../../shared/api';
import { confirmWithStepUp } from '../../../account';
import { stepUpCopy } from './step-up-copy';
import { stepUpRefusalText } from './step-up-words';

export type DestinationProof = { code: string } | { passkey: true };

const isSixDigits = (code: string): boolean => /^\d{6}$/.test(code.trim());

export async function confirmDestination(
  api: ApiClient,
  destination: { merchantId: string; railId: string; kind: string; ref: string },
  proof: DestinationProof,
): Promise<ApiResult<{ stepUpApprovalId: string }>> {
  if ('code' in proof && !isSixDigits(proof.code))
    return { ok: false, reason: 'error', code: 'portal.local', message: stepUpCopy.t('suCodeShort') };
  const approved = await confirmWithStepUp(
    api,
    { scope: 'pay.step_up.payoutDestination.set', purpose: 'payoutDestination.set', target: destination.ref, fields: { ...destination } },
    'code' in proof ? { totpCode: proof.code.trim() } : { passkey: true },
  );
  return approved.ok ? approved : { ...approved, message: stepUpRefusalText(approved) };
}

export async function confirmReceivingWallet(
  api: ApiClient,
  wallet: { merchantId: string; family: 'evm'; extendedPublicKey: string },
  proof: DestinationProof,
): Promise<ApiResult<{ stepUpApprovalId: string }>> {
  if ('code' in proof && !isSixDigits(proof.code))
    return { ok: false, reason: 'error', code: 'portal.local', message: stepUpCopy.t('suCodeShort') };
  const approved = await confirmWithStepUp(
    api,
    {
      scope: 'pay.step_up.receivingWallet.save',
      purpose: 'receivingWallet.save',
      target: wallet.extendedPublicKey,
      fields: { ...wallet },
    },
    'code' in proof ? { totpCode: proof.code.trim() } : { passkey: true },
  );
  return approved.ok ? approved : { ...approved, message: stepUpRefusalText(approved) };
}
