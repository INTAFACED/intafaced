import type { Known, Problem, Who } from '../plug';

/** Until their wallet is open nothing of theirs can be read or sent, so what stops a form is that, and its button opens the wallet. */
export const walletFirst = <T extends { readonly problems: readonly Problem[] }>(said: T, now: Known<Who>): T => {
  const next = 'value' in now && now.value.next?.wallet ? now.value.next : null;
  if (!next || !said.problems.some((one) => one.weight === 'stops')) return said;
  const words = ('value' in now && now.value.blocked) || 'Your wallet is not open in this tab yet.';
  return { ...said, problems: [{ field: 'account', words, weight: 'stops', next }] };
};
