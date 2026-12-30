import { formatUnits, parseUnits, type Hex } from 'viem';
import { NETWORK } from './network.js';
import type { PlanView, WalletView } from './schemas.js';
import { takenBy } from './signed/check.js';
import { hexOf, lowerHex } from './signed/hex.js';
import { orderAppData } from './signed/orders.js';
import { encodeRepeat, encodeStop, planId, scheduleId } from './signed/plans.js';

/** For tests of whoever reads these answers: a changed example that is still an answer the service could give. */
const tokenOf = (address: string) => {
  const is = NETWORK.tokens.find((t) => t.address.toLowerCase() === address.toLowerCase());
  if (is === undefined) throw new Error(`no such coin: ${address}`);
  return is;
};
const units = (amount: string | null, token: string): bigint => parseUnits(amount ?? '0', tokenOf(token).decimals);

/** This repeated order or stop with the numbers that belong to its own terms. `salt` makes it another one than its like. */
export function madePlan(plan: PlanView, salt: Hex = lowerHex(hexOf(plan.params?.salt ?? plan.id))): PlanView {
  const [wallet, account] = [lowerHex(hexOf(plan.wallet)), lowerHex(hexOf(plan.account))];
  const sides = { sellToken: tokenOf(plan.sellToken).address, buyToken: tokenOf(plan.buyToken).address, receiver: wallet };
  const { hash: appData } = orderAppData({ bps: 0, recipient: null });
  const [one, two] = plan.parts;
  const every = one === undefined || two === undefined ? 604_800 : (two.from - one.from) / (two.number - one.number);
  const openFor = one === undefined || plan.kind === 'stop' ? 3_600 : one.to - one.from + 1;
  const handler = plan.kind === 'stop' ? NETWORK.ours.stopOrder : NETWORK.ours.repeatOrder;
  const staticInput =
    plan.kind === 'stop'
      ? encodeStop({
          ...sides,
          sellAmount: units(plan.sellPerPart, plan.sellToken),
          leastAmount: units(plan.atLeast, plan.buyToken),
          trigger: parseUnits(plan.trigger ?? '0', 18),
          validTo: plan.endsAt,
          appData,
        })
      : encodeRepeat({
          ...sides,
          sellPerPart: units(plan.sellPerPart, plan.sellToken),
          leastPerPart: units(plan.atLeast, plan.buyToken),
          parts: plan.partsInAll,
          firstAt: plan.endsAt - (plan.partsInAll - 1) * every - openFor + 1,
          every,
          openFor,
          toleranceBps: plan.toleranceBps ?? 0,
          appData,
        });
  return {
    ...plan,
    id: planId({ handler, salt, staticInput }),
    schedule: plan.schedule && scheduleId({ funder: wallet, handler, account, salt }),
    params: { handler, salt, staticInput },
  };
}

/** The wallet with these orders, and of each coin just what they need. */
export function madeWallet(view: WalletView, more: Partial<Pick<WalletView, 'plans' | 'orders'>> = {}): WalletView {
  const all = { ...view, ...more };
  return {
    ...all,
    balances: all.balances.map((b) => {
      const { decimals } = tokenOf(b.token);
      const uses = all.plans.filter((p) => tokenOf(p.sellToken) === tokenOf(b.token)).reduce((n, p) => n + units(p.stillUses, b.token), 0n);
      return {
        ...b,
        neededForOrders: formatUnits(takenBy(all, b.token, 'orders') ?? 0n, decimals),
        neededForPlans: formatUnits(takenBy(all, b.token, 'plans') ?? 0n, decimals),
        neededFromAccount: formatUnits(uses, decimals),
      };
    }),
  };
}
