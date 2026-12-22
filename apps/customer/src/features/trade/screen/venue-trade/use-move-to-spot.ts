import { useRef, useState } from 'react';
import { useAccountMode } from '../../account/AccountMode';
import { draftId, keys, type VenueBalance } from '../../venue-api';
import { keepsDraft, useVenueActions, type ActionResult } from '../../venue/VenueKit';
import { useAppProduct } from '@intafaced/ui/product';
import { formatAmount } from '../../../../shared/money';
import { useSendReview, type SendReview } from '../../venue/use-send-review';
import type { TradeCopy } from './copy';
import { freeOf, PAY, PERP_CASH, units } from './math';

export interface MoveAsked {
  readonly amount: string;
  readonly left: string;
}

export type MoveToSpot = {
  free: string;
  pending: string | null;
  busy: boolean;
  message: string | null;
  review: SendReview<string, MoveAsked>;
  move: (amount: string) => Promise<void>;
};

type Mode = ReturnType<typeof useAccountMode>;

export const futuresFree = (mode: Mode, balances: readonly VenueBalance[] | null): string | null =>
  mode.state === 'known' && mode.read.mode === 'standard'
    ? ((mode.read.perps ? freeOf(mode.read.perps, PAY) : freeOf(balances, PERP_CASH)) ?? '0')
    : null;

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
  const phone = useAppProduct() === 'phone';
  const free = futuresFree(mode, balances);
  const freeNow = useRef(free);
  freeNow.current = free;
  const leaves = (amount: string): MoveAsked | null => {
    const left = (units(freeNow.current) ?? 0n) - (units(amount) ?? 0n);
    return left < 0n ? null : { amount, left: formatAmount(left) };
  };
  const review = useSendReview<string, MoveAsked>({
    scope: `move-to-spot:${owner}`,
    read: async (amount) => {
      const asked = leaves(amount);
      if (!asked) setMessage(t('Move not covered'));
      return { ok: true, value: asked };
    },
    check: async (was) => {
      const now = leaves(was.amount);
      return now === null ? { why: t('Move not covered') } : now.left === was.left ? 'same' : 'changed';
    },
    send: ({ amount }) => send(amount),
    noAnswer: t('Move unknown'),
  });
  if (free === null) return null;

  async function move(amount: string) {
    if (busy || review.stage !== 'idle') return;
    setMessage(null);
    if (phone || pending !== null) return send(amount);
    await review.open(amount);
  }

  async function send(amount: string) {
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
    }).catch((): ActionResult => ({ kind: 'unknown', clientOrderId: null, nonce: null }));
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
  return { free, pending, busy, message, review, move };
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
