import { judge, type Noted, type Of, type SendNotes } from './sends.js';

/** The same rule over a list, for tests that have no database. */
export function memorySendNotes(): SendNotes {
  const all = new Map<string, Noted[]>();
  const tries = new Map<string, number>();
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
      if (verdict === 'new') tries.set(one.hash, 1);
      if (verdict === 'again') tries.set(one.hash, (tries.get(one.hash) ?? 1) + 1);
      return verdict;
    },
    async forget(at, hash) {
      const mine = of(at);
      const n = mine.findIndex((one) => one.hash === hash);
      if (n < 0) return;
      const left = (tries.get(hash) ?? 1) - 1;
      tries.set(hash, left);
      if (left < 1) mine.splice(n, 1);
    },
    async tooLow(at, hash) {
      const mine = of(at);
      const n = mine.findIndex((one) => one.hash === hash);
      const one = mine[n];
      if (one) mine[n] = { ...one, tooLow: true };
    },
  };
}
