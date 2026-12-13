import { TRPCError } from '@intafaced/contracts/trpc';
import type { RefusalOf } from '@intafaced/contracts/procedure-mount';
import { PayHaltError } from './halts/store.js';
import { PayError } from './payment-service.js';
import { PayGuardRefusal } from './seams/guards.js';
import { AllowlistError } from './withdrawals/allowlist/errors.js';
import { WithdrawalApprovalError } from './withdrawals/approvals/errors.js';
import { WithdrawalNetworkRuleError } from './withdrawals/network-rules/service.js';
import { WithdrawalQuoteError } from './withdrawals/quotes/errors.js';

const TYPED = [
  AllowlistError,
  PayError,
  PayHaltError,
  PayGuardRefusal,
  WithdrawalApprovalError,
  WithdrawalNetworkRuleError,
  WithdrawalQuoteError,
];

export const payRefusal: RefusalOf = (err) => {
  if (!(err instanceof TRPCError)) return undefined;
  const cause: unknown = err.cause;
  const typed = TYPED.find((type) => cause instanceof type);
  return typed && cause instanceof typed ? { code: cause.code, error: err } : undefined;
};
