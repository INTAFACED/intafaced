import type { Amount } from '@intafaced/ledger-client';
import type {
  PaymentIntent,
  RailAdapter,
  RailCapability,
  RailEvent,
  RailHealth,
  RailResult,
  RailWebhookRequest,
  SettlementInstruction,
} from './rail-adapter.js';

export class BankPayoutAbsentAdapter implements RailAdapter {
  readonly id = 'bank-payout';
  readonly capabilities: readonly RailCapability[] = ['payout'];
  readonly mode = 'absent' as const;

  private readonly now: () => Date;
  private lastContact: Date;

  constructor(options: { now?: () => Date } = {}) {
    this.now = options.now ?? (() => new Date());
    this.lastContact = this.now();
  }

  health(): RailHealth {
    return {
      healthy: false,
      latencyMs: 0,
      lastUpdate: this.lastContact,
      reason: 'bank-payout has nothing configured — sponsor bank / licence required (socket.psp-partners). Every call refuses.',
    };
  }

  async authorize(_p: PaymentIntent): Promise<RailResult> {
    return this.refuse('authorize', _p.amount, _p.assetId);
  }

  async capture(_ref: string): Promise<RailResult> {
    return this.refuse('capture', 0n, 'UNKNOWN');
  }

  async refund(_ref: string, amount: Amount): Promise<RailResult> {
    return this.refuse('refund', amount, 'UNKNOWN');
  }

  async payout(s: SettlementInstruction): Promise<RailResult> {
    return this.refuse('payout', s.amount, s.assetId);
  }

  verifyWebhook(_req: RailWebhookRequest): RailEvent | null {
    return null;
  }

  private refuse(op: string, amount: Amount, assetId: string): RailResult {
    this.lastContact = this.now();
    return {
      ok: false,
      railRef: '',
      status: 'failed',
      amount,
      assetId,
      at: this.lastContact,
      failureCode: 'bank.not_configured',
      failureReason:
        `Rail bank-payout has NOTHING CONFIGURED for ${op}. ` +
        'A sponsor bank relationship is a commercial socket, not a code gap. No value moved.',
    };
  }
}
