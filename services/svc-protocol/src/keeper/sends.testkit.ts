import { judge, type Noted, type Of, type SendNotes } from './sends.js';

/** The same rule over a list, for tests that have no database. */
export function memorySendNotes(): SendNotes {
  const all = new Map<string, Noted[]>();
  const twice = new Set<string>();
  const of = ({ chainId, signer }: Of): Noted[] => {
    const name = `${chainId}:${signer.toLowerCase()}`;
    const mine = all.get(name) ?? [];
    all.set(name, mine);
    return mine;
  };
  return {
    from: async (at, nonce) => of(at).filter((one) => one.nonce >= nonce),
    async note(at, one, over) {
      const verdict = judge(of(at), one, over);
      if (verdict === 'new') of(at).push({ ...one, tooLow: false });
      if (verdict === 'again') twice.add(one.hash);
      return verdict;
    },
    async forget(at, hash) {
      const mine = of(at);
      const n = mine.findIndex((one) => one.hash === hash);
      if (n >= 0 && !twice.has(hash)) mine.splice(n, 1);
    },
    async tooLow(at, hash) {
      const mine = of(at);
      const n = mine.findIndex((one) => one.hash === hash);
      const one = mine[n];
      if (one) mine[n] = { ...one, tooLow: true };
    },
  };
}
