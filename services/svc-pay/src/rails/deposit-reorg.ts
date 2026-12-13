import type { Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { depositWire, postPayRecipe } from '../ledger-receipt.js';
import type { RampLedger } from '../ledger-client.js';

export interface ChainHeightHash {
  hashAt(height: string): Promise<string | null>;
}

export interface CreditedDepositBlock {
  readonly depositId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly rail: string;
  readonly railRef: string;
  readonly height: string;
  readonly blockHash: string;
}

export interface DepositReorgPost {
  readonly depositId: string;
  readonly txId: string;
}

function sameHash(recorded: string, reported: string): boolean {
  return recorded.trim().toLowerCase() === reported.trim().toLowerCase();
}

export class DepositBlockReorg {
  private readonly credits = new Map<string, CreditedDepositBlock>();
  private readonly reversed = new Set<string>();

  constructor(
    private readonly chain: ChainHeightHash,
    private readonly ledger: Pick<RampLedger, 'balance' | 'postRecipe'>,
  ) {}

  note(credit: CreditedDepositBlock): void {
    const depositId = credit.depositId.trim();
    if (!depositId) throw new Error('deposit id is required');
    const existing = this.credits.get(depositId);
    if (existing) {
      const same =
        existing.userId === credit.userId &&
        existing.assetId === credit.assetId &&
        existing.amount === credit.amount &&
        existing.rail === credit.rail &&
        existing.railRef === credit.railRef &&
        existing.height === credit.height &&
        sameHash(existing.blockHash, credit.blockHash);
      if (!same) throw new Error(`deposit ${depositId} was already noted with different terms`);
      return;
    }
    this.credits.set(depositId, { ...credit, depositId });
  }

  async observe(): Promise<readonly DepositReorgPost[]> {
    const posted: DepositReorgPost[] = [];
    for (const credit of this.credits.values()) {
      if (this.reversed.has(credit.depositId)) continue;
      const reported = await this.chain.hashAt(credit.height);
      if (reported == null) continue;
      const next = reported.trim();
      if (next.length === 0 || sameHash(credit.blockHash, next)) continue;
      const call: PostRecipeCall = {
        recipe: 'depositReverse',
        input: depositWire({
          depositId: credit.depositId,
          userId: credit.userId,
          assetId: credit.assetId,
          amount: credit.amount,
          rail: credit.rail,
          railRef: credit.railRef,
        }),
      };
      const tx = await postPayRecipe(this.ledger, call);
      this.reversed.add(credit.depositId);
      posted.push({ depositId: credit.depositId, txId: tx.id });
    }
    return posted;
  }
}
