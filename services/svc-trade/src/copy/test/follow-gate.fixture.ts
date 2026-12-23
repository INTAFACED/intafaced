import { MemoryLedger, parseAmount, type AccountRef, type Balance } from '@intafaced/ledger-client';
import { rawFund } from '@intafaced/ledger-client/testing/raw-posts';
import type { CopyTier } from '../follow-gate.js';
import type { CopyMinInvestment } from '../follow-rules.js';

export const OPEN_FOLLOW_GATE: { readonly minTier: CopyTier; readonly minInvestment: CopyMinInvestment } = {
  minTier: 'basic',
  minInvestment: { published: true, amount: parseAmount('1') },
};

export class GateOpenLedger extends MemoryLedger {
  private readonly funded = new Set<string>();

  override async balances(ownerType: AccountRef['ownerType'], ownerId: string): Promise<Balance[]> {
    if (ownerType === 'user' && !this.funded.has(ownerId)) {
      this.funded.add(ownerId);
      await this.post(rawFund({ userId: ownerId, assetId: 'USDT', amount: parseAmount('1000000'), ref: `gate-${ownerId}` }));
    }
    return super.balances(ownerType, ownerId);
  }
}
