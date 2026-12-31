import type { Known, Plug } from '../../plug';
import type { PaydayPlan } from '../../plug/payday';
import type { SpendPart } from '../../plug/spend';
import { matchesPayday, payable, paydayLimit } from '../../base/payday-bills';
import type { Later } from '../later';

export function spendPart(spend: Later<SpendPart>): SpendPart {
  return {
    now: spend.live((part) => part.now),
    trading: spend.live((part) => part.trading),
    mayLeave: (out) => spend.here()?.mayLeave(out) ?? false,
  };
}

/** Asked again at the wallet, including when the amount on the screen has not changed. */
export function paydayAllowed(
  plug: Plug,
  plan: Known<PaydayPlan>,
  request: { key: string; owner: string; amount: string; practice: boolean; signedIn: boolean },
): boolean {
  const { key, owner, amount, practice, signedIn } = request;
  const limit = paydayLimit(plug);
  return (
    practice &&
    signedIn &&
    plan.is === 'known' &&
    matchesPayday(plan.value, key, owner, amount) &&
    !!limit &&
    payable(amount, limit.trading.read()) === amount &&
    limit.mayLeave(amount)
  );
}
