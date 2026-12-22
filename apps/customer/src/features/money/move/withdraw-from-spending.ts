import type { OwnMoveView } from '@intafaced/contracts/bank-trading-account-reads';
import { BANK_OWN_MOVES_MESSAGE } from '@intafaced/contracts/bank-own-moves-procedures';
import { BANK_OWN_MOVES_TO_WALLET } from '@intafaced/contracts/bank-own-moves-2-procedures';
import type { StepUpBegin } from '../../account';
import type { useSession } from '../../session';
import type { SignResult } from '../../protocol';

type Api = Pick<ReturnType<typeof useSession>['api'], 'call'>;
type Sign = (request: { kind: 'message'; message: string }) => Promise<SignResult>;

/** One withdrawal from Spending to the person's own wallet. Its id is the partner's business key, so asking again never pays twice. */
export type SpendingAsk = { moveId: string; amount: string; asset: string; wallet: string };
/** What the bank was asked with, kept so that a lost answer is asked again word for word. */
export type SpendingAsked = { ask: SpendingAsk; walletSignature: string; stepUpApprovalId: string };

export type SpendingSent =
  | { kind: 'sent'; move: OwnMoveView }
  | { kind: 'unknown'; asked: SpendingAsked; detail: string; code?: string }
  | { kind: 'confirm-again'; detail: string; code?: string }
  | { kind: 'refused'; detail: string; code?: string }
  | { kind: 'wallet'; status: 'rejected' | 'failed'; detail: string };

const terms = (ask: SpendingAsk) => ({
  moveId: ask.moveId,
  assetId: ask.asset,
  amount: ask.amount,
  wallet: ask.wallet,
  direction: 'out' as const,
});

export function spendingStepUp(ask: SpendingAsk): StepUpBegin {
  return {
    scope: 'bank.step_up.ownMoves.toWallet',
    purpose: 'ownMoves.toWallet',
    target: ask.wallet,
    amount: ask.amount,
    fields: terms(ask),
  };
}

/** A withdrawal the partner may have paid and nobody heard the end of: asked again under its own id, never as a new one. */
export function unfinishedOut(moves: readonly OwnMoveView[], wallet: string): SpendingAsk[] {
  return moves
    .filter((m) => m.direction === 'out' && m.status === 'opening' && m.wallet.toLowerCase() === wallet.toLowerCase())
    .map((m) => ({ moveId: m.id, amount: m.amount, asset: m.assetId, wallet: m.wallet }));
}

export async function askSpending(api: Api, asked: SpendingAsked, again: boolean): Promise<SpendingSent> {
  const moved = await api.call(BANK_OWN_MOVES_TO_WALLET, {
    ...terms(asked.ask),
    walletSignature: asked.walletSignature,
    stepUpApprovalId: asked.stepUpApprovalId,
  });
  if (moved.ok) return { kind: 'sent', move: moved.data };
  const failure = { detail: moved.message, ...(moved.code ? { code: moved.code } : {}) };
  if (moved.code?.startsWith('bank.step_up_')) return { kind: 'confirm-again', ...failure };
  const lost = again || moved.reason === 'uncertain' || moved.code === 'bank.partner_reply_lost';
  return lost ? { kind: 'unknown', asked, ...failure } : { kind: 'refused', ...failure };
}

export async function sendFromSpending(
  api: Api,
  sign: Sign,
  ask: SpendingAsk,
  stepUpApprovalId: string,
  again: boolean,
): Promise<SpendingSent> {
  const words = await api.call(BANK_OWN_MOVES_MESSAGE, terms(ask));
  if (!words.ok) return { kind: 'refused', detail: words.message, ...(words.code ? { code: words.code } : {}) };
  const signed = await sign({ kind: 'message', message: words.data.message });
  if (signed.status !== 'signed')
    return {
      kind: 'wallet',
      status: signed.status === 'rejected' ? 'rejected' : 'failed',
      detail: signed.status === 'failed' ? signed.message : '',
    };
  return askSpending(api, { ask, walletSignature: signed.signature, stepUpApprovalId }, again);
}
