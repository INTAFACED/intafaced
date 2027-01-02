import type { Known, Problem, Who } from '../plug';

/**
 * Until their wallet is open nothing of theirs can be read or sent, so what stops a form is that, and its button opens the wallet. For whoever isn't
 * signed in nothing is on its way either: what stops them is that, and never "Reading the market".
 */
export const walletFirst = <T extends { readonly problems: readonly Problem[] }>(said: T, now: Known<Who>): T => {
  if ('value' in now && now.value.as === 'visitor' && said.problems.some((one) => one.weight === 'stops'))
    return { ...said, problems: [{ field: 'account', words: now.value.blocked ?? 'Sign in to trade.', weight: 'stops' }] };
  // Their wallet is still being made or looked for: that is what it waits for, and not the market.
  if ('value' in now && now.value.noWalletYet && now.value.blocked && said.problems.some((one) => one.weight === 'stops'))
    return { ...said, problems: [{ field: 'account', words: now.value.blocked, weight: 'stops', reading: true }] };
  const next = 'value' in now && now.value.next?.wallet ? now.value.next : null;
  if (!next || !said.problems.some((one) => one.weight === 'stops')) return said;
  const words = ('value' in now && now.value.blocked) || 'Your wallet is not open in this tab yet.';
  return { ...said, problems: [{ field: 'account', words, weight: 'stops', next }] };
};
