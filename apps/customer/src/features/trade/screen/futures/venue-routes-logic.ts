import { parseAmount } from '../../../../shared/money';

export type ApprovalState = 'not_needed' | 'reading' | 'approved' | 'needed';

export function approvalState(
  carries: boolean,
  feeBps: string | null,
  read: { readonly approved: string | null; readonly failed: boolean },
): ApprovalState {
  if (!carries) return 'not_needed';
  if (read.approved === null) return read.failed ? 'needed' : 'reading';
  return feeBps !== null && parseAmount(read.approved) >= parseAmount(feeBps) ? 'approved' : 'needed';
}

export async function approvalAtConfirm(
  carries: boolean,
  feeBps: string | null,
  polled: ApprovalState,
  readAgain: () => Promise<{ readonly ok: true; readonly data: { readonly value: string } } | { readonly ok: false }>,
): Promise<ApprovalState> {
  if (polled === 'approved' || polled === 'not_needed') return polled;
  const fresh = carries ? await readAgain() : null;
  return approvalState(carries, feeBps, {
    approved: fresh?.ok ? fresh.data.value : null,
    failed: fresh !== null && !fresh.ok,
  });
}
