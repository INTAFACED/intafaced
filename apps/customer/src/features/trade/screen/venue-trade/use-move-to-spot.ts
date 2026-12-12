import { useRef, useState } from 'react';
import { useAccountMode } from '../../account/AccountMode';
import { draftId, keys, type VenueBalance } from '../../venue-api';
import { keepsDraft, useVenueActions, type ActionResult } from '../../venue/VenueKit';
import type { TradeCopy } from './copy';
import { freeOf, PAY, PERP_CASH } from './math';

export type MoveToSpot = {
  free: string;
  pending: string | null;
  busy: boolean;
  message: string | null;
  move: (amount: string) => Promise<void>;
};

type Mode = ReturnType<typeof useAccountMode>;

/** Free USDC on the futures side, when the account keeps the two sides apart. */
export const futuresFree = (mode: Mode, balances: readonly VenueBalance[] | null): string | null =>
  mode.state === 'known' && mode.read.mode === 'standard'
    ? ((mode.read.perps ? freeOf(mode.read.perps, PAY) : freeOf(balances, PERP_CASH)) ?? '0')
    : null;

/** The person's free USDC on the futures side of the same venue account, and the one signed move that brings it to spot. */
export function useMoveToSpot(
  owner: string,
  balances: readonly VenueBalance[] | null,
  onMoved: () => void,
  t: TradeCopy,
): MoveToSpot | null {
  const mode = useAccountMode(owner);
  const { run, resend } = useVenueActions(owner);
  const kept = useRef<{ key: string; amount: string } | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const free = futuresFree(mode, balances);
  if (free === null) return null;

  async function move(amount: string) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    const same = kept.current;
    const sent = same ?? { key: keys.spotPerpsMove(owner, 'perps_to_spot', draftId()), amount };
    kept.current = sent;
    const result = await (same ? resend : run)({
      kind: 'spot_perps_transfer',
      direction: 'perps_to_spot',
      asset: PAY,
      amount: sent.amount,
      moveKey: sent.key,
    });
    const unknown = result.kind === 'unknown';
    if (!unknown && !(keepsDraft(result) && result.kind === 'waiting')) kept.current = null;
    setPending(unknown ? sent.amount : null);
    setMessage(wordsOf(result, t));
    setBusy(false);
    if (result.kind === 'outcome' && result.outcome.accepted) {
      mode.reload();
      onMoved();
    }
  }
  return { free, pending, busy, message, move };
}

function wordsOf(result: ActionResult, t: TradeCopy): string | null {
  switch (result.kind) {
    case 'outcome':
      return result.outcome.accepted ? null : t('Move refused', { detail: result.outcome.refusal.detail });
    case 'unknown':
      return t('Move unknown');
    case 'rejected':
      return t('Move declined');
    case 'waiting':
      return t('Move waiting');
    default:
      return t('Move refused', { detail: result.message });
  }
}
