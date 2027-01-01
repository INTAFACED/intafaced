import type { Known, Plug } from '../../plug';
import type { PaydayPlan } from '../../plug/payday';
import type { SpendPart } from '../../plug/spend';
import { matchesPayday, payable, paydayLimit, paydayTo } from '../../base/payday-bills';
import type { Later } from '../later';

/** `Required`: a field the screens may live without is still passed on, or this doesn't compile. */
export function spendPart(spend: Later<SpendPart>): Required<SpendPart> {
  return {
    now: spend.live((part) => part.now),
    trading: spend.live((part) => part.trading),
    mayLeave: (out) => spend.here()?.mayLeave(out) ?? false,
    savesOn: () => spend.here()?.savesOn?.() ?? null,
    openOurs: async () => void (await spend.here()?.openOurs?.()),
  };
}

/** Asked again at the wallet, including when the amount on the screen has not changed. */
export function paydayAllowed(
  plug: Plug,
  plan: Known<PaydayPlan>,
  request: { key: string; owner: string; amount: string; into?: 'wallet' | 'spending'; practice: boolean; signedIn: boolean },
): boolean {
  const { key, owner, amount, into = 'spending', practice, signedIn } = request;
  const limit = paydayLimit(plug);
  return (
    practice &&
    signedIn &&
    plan.is === 'known' &&
    paydayTo(plan.value) === into &&
    matchesPayday(plan.value, key, owner, amount) &&
    !!limit &&
    payable(amount, limit.trading.read(), into) === amount &&
    limit.mayLeave(amount)
  );
}
