/**
 * Whether a transfer is one that safe money asks about, and what stands over it while nobody can say what must stay safe. Apart from the sums in
 * `engine.ts`, which come in a file of their own: until it is here, a transfer into trading is held as slowly as one whose safe money can't be read.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import { PAR_ASSETS } from '../../../../features/money/screen/standing.ts';
import { formatDec } from '../../risk/draft-impact.ts';
import { SAFE_DIP_AFTER_LOSS_HOLD_MS, SAFE_DIP_HOLD_MS, SAFE_NORMAL_HOLD_MS, type SafeMoveCheck } from '../../../plug/safe-money.ts';
import { parseExactDec } from './target.ts';
import type { SafeDraftMoveFact } from './types.ts';

export const CLEAR_MOVE: SafeMoveCheck = {
  is: 'clear',
  dipAmount: null,
  outsideBefore: null,
  outsideAfter: null,
  afterLoss: false,
  holdMs: SAFE_NORMAL_HOLD_MS,
  line: null,
  why: null,
};

/** How much goes into trading. Null: a withdrawal, a move outside trading, a payment to somebody, another coin, or no amount yet. Those are never touched. */
export function intoTrading(draft: SafeDraftMoveFact | null | undefined): bigint | null {
  if (!draft || draft.do !== 'move' || draft.to !== 'trading' || draft.from === 'trading') return null;
  if (!PAR_ASSETS.has(coinName(draft.asset))) return null;
  const amount = parseExactDec(draft.amount, true);
  return amount === null || amount <= 0n ? null : amount;
}

const UNREAD = {
  target: 'Your safe money can’t be checked right now. Still move this to trading?',
  outside: 'Your balance outside trading can’t be read right now. Still move this to trading?',
} as const;
/** What must stay safe, or what lies outside trading, can't be read. */
export const unreadMove = (what: keyof typeof UNREAD, amount: bigint, afterLoss: boolean, why: string | null): SafeMoveCheck => ({
  is: 'unknown',
  dipAmount: null,
  outsideBefore: null,
  outsideAfter: null,
  afterLoss,
  holdMs: afterLoss ? SAFE_DIP_AFTER_LOSS_HOLD_MS : SAFE_DIP_HOLD_MS,
  line: {
    id: `loss:safe-${what}-unread`,
    moment: 'loss',
    urgency: 'safe-money',
    words: UNREAD[what],
    button: 'Cancel move',
    press: { open: 'dismiss' },
    stake: formatDec(amount),
    until: null,
    unread: true,
  },
  why,
});
