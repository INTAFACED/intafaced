import { formatAmount, parseAmount, SCALE } from '@intafaced/ledger-client/money';
import type { AssistantProposal, AssistantReview } from '@intafaced/contracts/identity-assistant-procedures';

const exact = (amount: string) => formatAmount(parseAmount(amount));

/** One representation from the proposal onward. The Lab, the owner and the run see the same digits. */
export function normalized(p: AssistantProposal): AssistantProposal {
  switch (p.tool) {
    case 'test':
      return { ...p, money: exact(p.money), order: exact(p.order), stopPercent: exact(p.stopPercent) };
    case 'prepare_run':
      return {
        ...p,
        maxOpen: exact(p.maxOpen),
        maxLeverage: exact(p.maxLeverage),
        dailyLoss: exact(p.dailyLoss),
        totalLoss: exact(p.totalLoss),
      };
    case 'prepare_payment':
      return { ...p, amount: exact(p.amount) };
  }
}

/** Match Lab's dollar order and stop bounds, and check that one trade fits before reserving the proposal. */
export function fits(idea: AssistantReview['idea'], limits?: AssistantReview['limits']): boolean {
  const order = parseAmount(idea.order),
    money = parseAmount(idea.money),
    stop = parseAmount(idea.stopPercent);
  if (order < parseAmount('10') || order > money || stop < parseAmount('0.1') || stop > parseAmount('50')) return false;
  if (!limits) return true;
  const total = parseAmount(limits.totalLoss);
  return (
    total <= money &&
    parseAmount(limits.dailyLoss) <= total &&
    parseAmount(limits.maxOpen) >= order &&
    parseAmount(limits.maxLeverage) * money >= order * SCALE
  );
}
