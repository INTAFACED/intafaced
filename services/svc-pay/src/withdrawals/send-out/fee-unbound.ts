import { PayError } from '../../payment-service.js';

const LEDGER_WITHDRAW_FEE_UNBOUND = 'ledger.withdraw_fee_unbound';

export interface WithdrawFeeUnboundAlert {
  readonly withdrawalId: string;
  readonly step: 'hold' | 'settle' | 'reverse';
  readonly message: string;
}

let sink: (alert: WithdrawFeeUnboundAlert) => void = () => undefined;

export function setWithdrawFeeUnboundSink(next: ((alert: WithdrawFeeUnboundAlert) => void) | null): void {
  sink = next ?? (() => undefined);
}

function isWithdrawFeeUnbound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === LEDGER_WITHDRAW_FEE_UNBOUND;
}

export function refuseIfFeeUnbound(error: unknown, withdrawalId: string, step: WithdrawFeeUnboundAlert['step']): void {
  if (!isWithdrawFeeUnbound(error)) return;
  const message = error instanceof Error ? error.message : LEDGER_WITHDRAW_FEE_UNBOUND;
  try {
    sink({ withdrawalId, step, message });
  } catch {
  }
  throw new PayError(
    `The ledger refused this withdrawal's ${step}: its fee is not the one its hold carries. Nothing was posted; an operator must look`,
    'pay.withdrawal_fee_unbound',
    { withdrawalId, step },
  );
}
