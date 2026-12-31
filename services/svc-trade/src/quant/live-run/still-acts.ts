import { z } from 'zod';

const ASK_MS = 5_000;
/** The payments answer names the newest repeats and no more than these. With as many, an older one may be missing. */
const MOST_REPEATS = 50;

/**
 * What goes on by itself and can't be ended from here: orders in a person's own wallet, which only their signature ends, and payments that repeat,
 * which are no trades and are never ended unasked.
 */
export type StillActs =
  | {
      readonly kind: 'wallet_orders';
      readonly wallet: string;
      readonly orders: readonly string[];
      /** Made with another app in the same wallet. Nobody here knows what they do. */
      readonly ofOtherApps: readonly string[];
    }
  | {
      readonly kind: 'payment';
      readonly id: string;
      /** Their name. Null: they show none. */
      readonly to: string | null;
      readonly amount: string;
      readonly every: string;
      /** Already stopped by the person, but the last one could still be taken. */
      readonly isStopping: boolean;
    }
  | {
      /** Signed ahead for a later day, for something they bought. The next one, and how many of the same come after it. */
      readonly kind: 'signed';
      readonly id: string;
      readonly title: string;
      readonly to: string | null;
      readonly amount: string;
      readonly from: string;
      readonly more: number;
    };
export type StillKind = StillActs['kind'];
/** Asks as the person themselves. `known` false: more may go on than is named. */
export interface AsksStill {
  readonly kind: StillKind;
  readonly ask: (forwarded: Readonly<Record<string, string>>) => Promise<{ readonly known: boolean; readonly acts: readonly StillActs[] }>;
}

const walletsSchema = z.object({
  isOff: z.boolean(),
  wallets: z.array(
    z.object({ wallet: z.string(), known: z.boolean(), runs: z.array(z.object({ id: z.string() })), elsewhere: z.array(z.string()) }),
  ),
});
const paymentsSchema = z.object({
  repeats: z.array(
    z.object({
      id: z.string(),
      state: z.enum(['to_sign', 'active', 'stopping', 'stopped', 'ended', 'expired', 'unclear']),
      to: z.object({ handle: z.string().nullable() }),
      amount: z.string(),
      every: z.string(),
    }),
  ),
});
const signedSchema = z.object({
  open: z.array(
    z.object({
      id: z.string(),
      room: z.string(),
      state: z.string(),
      amount: z.string(),
      validFrom: z.string().nullable(),
      what: z.object({ title: z.string(), payee: z.string().nullable() }),
    }),
  ),
});
/** What people pay each other again and again is named by whoever keeps it, and what goes into their own savings leaves nobody. */
const NAMED_ELSEWHERE: ReadonlySet<string> = new Set(['people-pay', 'save']);
type Signed = Extract<StillActs, { kind: 'signed' }>;
/** Twelve months of one membership are one thing that goes on. */
function together(open: z.infer<typeof signedSchema>['open']): readonly Signed[] {
  const all = new Map<string, Signed>();
  const later = open.flatMap((one) =>
    one.state === 'later' && one.validFrom !== null && !NAMED_ELSEWHERE.has(one.room) ? [{ ...one, from: one.validFrom }] : [],
  );
  for (const { id, room, amount, from, what } of later.sort((a, b) => Date.parse(a.from) - Date.parse(b.from))) {
    const name = JSON.stringify([room, what.title, what.payee, amount]);
    const first = all.get(name);
    all.set(
      name,
      first ? { ...first, more: first.more + 1 } : { kind: 'signed', id, title: what.title, to: what.payee, amount, from, more: 0 },
    );
  }
  return [...all.values()];
}

/** Each blank address is a service that doesn't run beside this one, so nothing was ever begun there. */
export function asksStill(
  urls: { readonly wallets: string; readonly payments: string; readonly signed: string },
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): readonly AsksStill[] {
  const read = async (base: string, path: string, forwarded: Readonly<Record<string, string>>): Promise<unknown> => {
    const response = await fetchFn(`${base.trim().replace(/\/+$/, '')}${path}`, {
      headers: { ...forwarded },
      redirect: 'error',
      signal: AbortSignal.timeout(ASK_MS),
    });
    if (!response.ok) throw new Error(`answered ${response.status}`);
    return response.json();
  };
  const all: AsksStill[] = [];
  if (urls.wallets.trim() !== '')
    all.push({
      kind: 'wallet_orders',
      ask: async (forwarded) => {
        const { isOff, wallets } = walletsSchema.parse(await read(urls.wallets, '/v1/acting', forwarded));
        const acts = wallets
          .filter((one) => one.runs.length > 0 || one.elsewhere.length > 0)
          .map(({ wallet, runs, elsewhere }) => ({
            kind: 'wallet_orders' as const,
            wallet,
            orders: runs.map((one) => one.id),
            ofOtherApps: elsewhere,
          }));
        // Should it ever say "not off" for a reason that isn't named here, that counts.
        return { known: wallets.every((one) => one.known) && (isOff || acts.length > 0), acts };
      },
    });
  if (urls.payments.trim() !== '')
    all.push({
      kind: 'payment',
      ask: async (forwarded) => {
        const { repeats } = paymentsSchema.parse(await read(urls.payments, '/v1/overview', forwarded));
        const acts = repeats
          .filter(({ state }) => state === 'active' || state === 'stopping')
          .map(({ id, to, amount, every, state }) => ({
            kind: 'payment' as const,
            id,
            to: to.handle,
            amount,
            every,
            isStopping: state === 'stopping',
          }));
        return { known: repeats.length < MOST_REPEATS && repeats.every(({ state }) => state !== 'unclear'), acts };
      },
    });
  if (urls.signed.trim() !== '')
    all.push({
      kind: 'signed',
      ask: async (forwarded) => ({ known: true, acts: together(signedSchema.parse(await read(urls.signed, '/v1/open', forwarded)).open) }),
    });
  return all;
}
