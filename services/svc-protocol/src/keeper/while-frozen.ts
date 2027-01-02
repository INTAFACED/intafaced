import {
  freezeReader,
  FreezeUnanswered,
  signInReader,
  stopReader,
  type FreezeReader,
  type PauseReader,
  type SignInReader,
  type StopReader,
} from '@intafaced/feature-kit';
import { decodeFunctionData, getAddress, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { Keeper } from './look.js';

const { abi } = loadArtifact('AccountKeeper');

/** Why a call stays here: its person froze their account, nobody could say whether they did, or payments are stopped for everybody. */
export type Held = 'frozen' | 'unanswered' | 'stopped';
/** Who may have frozen something that this call is about. */
export interface About {
  readonly chainId: number;
  /** The key that signs it. */
  readonly signer: Address;
  /** The protected account it goes to, and the key that owns that one now. Null: there is none. */
  readonly account: { readonly at: Address; readonly owner: Address } | null;
}
export interface FreezeDeps {
  readonly freeze: FreezeReader;
  /** Whether payments are stopped for everybody. Asked in the same moment, for whatever pays somebody. */
  readonly stop: StopReader;
  /** Everybody the signer is a known wallet of, and those who follow the account and showed the key that owns it now. */
  readonly peopleOf: (about: About) => Promise<readonly string[]>;
}
export interface Call {
  /** Whoever is signed in and hands it in. It can be somebody else than the one whose key signed it. */
  readonly by: string;
  readonly from: Address;
  readonly data: Hex;
}

/** `needed`: protected accounts are on, or made wallets send. Then the service doesn't start unless it can ask, or everything would be held and nobody knew why. */
export function freezeFromSetting({
  needed,
  url,
  secret,
  s2s,
}: {
  readonly needed: boolean;
  readonly url: string | undefined;
  readonly secret: string | undefined;
  readonly s2s?: Parameters<typeof freezeReader>[0]['s2s'];
}): FreezeReader & PauseReader & SignInReader {
  const at = { url: url ?? '', secret: secret ?? '', s2s, service: 'svc-protocol', timeoutMs: 2_000 } as const;
  if (url && secret) return { ...freezeReader(at), ...signInReader(at) };
  if (needed)
    throw new Error(
      'protocol.identity_unset: with PROTOCOL_ACCOUNT_KEEPERS or PROTOCOL_WALLET_NODE_URLS set IDENTITY_URL and INTERNAL_SERVICE_SECRET too, or nobody could say whether an account is frozen',
    );
  const nobody = () => Promise.reject(new FreezeUnanswered('svc-identity is not set'));
  return { frozen: nobody, paused: nobody, signInOf: nobody };
}

/** `needed`: protected accounts are on. Then the service doesn't start unless it can ask, or nobody could be paid and nobody knew why. */
export function stopFromSetting({ needed, url }: { readonly needed: boolean; readonly url: string | undefined }): StopReader {
  if (url) return stopReader({ url });
  if (needed)
    throw new Error(
      'protocol.stop_unset: with PROTOCOL_ACCOUNT_KEEPERS set LEDGER_URL too, which says whether payments are stopped for everybody',
    );
  return { stopped: async () => true };
}

/** They take nothing out and loosen nothing, whatever stands in them. */
const TIGHTENS: ReadonlySet<string> = new Set(['alive', 'stop', 'stopAll']);
/**
 * How somebody gets their account back, or takes over one that is left to them, with a key that isn't in a wallet of ours. `make` and `take` also name
 * friends, an heir and limits that count at once, so none of these tightens anything: a wallet of ours signs them only while nothing holds it.
 */
const TAKES_OVER: ReadonlySet<string> = new Set(['make', 'makeWith', 'recover', 'take', 'inherit']);
const address = z.string().transform((value) => getAddress(value));
const [onSafe, daily, limit, cap] = [
  z.tuple([address]).rest(z.unknown()),
  z.tuple([address, address]),
  z.tuple([address, address, z.object({ perDay: z.bigint(), perPayee: z.bigint() })]),
  z.tuple([address, address, address, z.bigint()]),
];
/** An allowance of nothing a day ends the one there is. */
const allowance = z.tuple([address, address, z.object({ perDay: z.bigint() })]);
const perDayAndPayee = z.tuple([z.bigint(), z.bigint()]);
const perDayOfCap = z.tuple([z.bigint(), z.boolean()]);
const ownerOf = z.object({ owner: address });
/** What takes money out: `pay` within the limits and allowances, `paySlowly` after a wait. */
const PAYS: ReadonlySet<string> = new Set(['pay', 'paySlowly']);
const payment = z.tuple([address, address, address, z.bigint()]);
const ownKeys = z.object({ owner: address, daily: address });
const same = (one: string, other: string): boolean => one.toLowerCase() === other.toLowerCase();

const read = (data: Hex): { readonly name: string; readonly args: unknown } | null => {
  try {
    const { functionName, args } = decodeFunctionData({ abi, data });
    return { name: functionName, args };
  } catch {
    return null;
  }
};

interface Named {
  readonly name: string;
  readonly args: unknown;
}
/** No everyday wallet at all is what somebody does whose wallet was stolen. */
const tightensAlways = ({ name, args }: Named): boolean =>
  TIGHTENS.has(name) ||
  (name === 'setDaily' && daily.safeParse(args).data?.[1] === zeroAddress) ||
  (name === 'allow' && allowance.safeParse(args).data?.[2].perDay === 0n);
/** Handed in at once, and nobody is asked. */
const goesAtOnce = (what: Named): boolean => TAKES_OVER.has(what.name) || tightensAlways(what);

/**
 * While somebody has frozen their account, nothing of ours hands in a call that takes money out of their protected account or loosens it. Asked right
 * before a call goes to the network, and the answer is never kept. What tightens it goes at once and asks nobody, and so does the way back. The
 * contract knows nothing of a freeze: whoever has a key and reaches the network without us is held by the contract's own rules alone.
 */
export function whileFrozen({ freeze, stop, peopleOf }: FreezeDeps) {
  const ask = ({ client, keeper }: Keeper, functionName: string, args: readonly unknown[]) =>
    client.readContract({ address: keeper, abi, functionName, args });

  /** A limit that rises nowhere. One that can't be compared counts as one that does. */
  async function tightens(at: Keeper, { name, args }: Named): Promise<boolean> {
    try {
      if (name === 'setLimit') {
        const [safe, token, wanted] = limit.parse(args);
        const [perDay, perPayee] = perDayAndPayee.parse(await ask(at, 'limitOf', [safe, token]));
        return wanted.perDay <= perDay && wanted.perPayee <= perPayee;
      }
      if (name !== 'setCap') return false;
      const [safe, token, payee, wanted] = cap.parse(args);
      return wanted <= perDayOfCap.parse(await ask(at, 'capOf', [safe, token, payee]))[0];
    } catch {
      return false;
    }
  }

  /** It takes nothing out and loosens nothing. A wallet of ours signs only these while its person froze everything or stopped payments. */
  async function protects(at: Keeper, data: Hex): Promise<boolean> {
    const what = read(data);
    return what !== null && (tightensAlways(what) || (await tightens(at, what)));
  }
  /** What a freeze lets through from a key that no wallet of ours has: the same, and the way back. */
  async function getsThrough(at: Keeper, data: Hex): Promise<boolean> {
    const what = read(data);
    return what !== null && (goesAtOnce(what) || (await tightens(at, what)));
  }

  async function holds(people: readonly string[]): Promise<Held | null> {
    const said = await Promise.all(
      [...new Set(people.map((one) => one.toLowerCase()))].map((one) =>
        freeze.frozen(one).then(
          (is) => (is ? ('frozen' as const) : null),
          () => 'unanswered' as const,
        ),
      ),
    );
    return said.find((one) => one === 'frozen') ?? said.find((one) => one !== null) ?? null;
  }

  /**
   * It pays somebody: also themselves with an allowance, which takes it from another person. Back to a key that the account has now, its main key or its
   * everyday wallet, it pays nobody. Where that can't be read it counts as a payment.
   */
  async function paysSomebody(at: Keeper, what: Named | null): Promise<boolean> {
    if (!what || !PAYS.has(what.name)) return false;
    try {
      const [safe, , to] = payment.parse(what.args);
      const { owner, daily: everyday } = ownKeys.parse(await ask(at, 'accountOf', [safe]));
      return to === zeroAddress || (to !== owner && to !== everyday);
    } catch {
      return true;
    }
  }

  async function everybody(at: Keeper & { readonly chainId: number }, { by, from }: Call, args: unknown): Promise<readonly string[]> {
    const safe = onSafe.safeParse(args).data?.[0];
    const owner = safe && ownerOf.parse(await ask(at, 'accountOf', [safe])).owner;
    const account = safe && owner && owner !== zeroAddress ? { at: safe, owner } : null;
    return [by, ...(await peopleOf({ chainId: at.chainId, signer: from, account }))];
  }

  /** Null: it may go. `onlyOf`: asked of this person alone, for whoever only tries a call and has shown no key for it. */
  async function heldFor(at: Keeper & { readonly chainId: number }, call: Call, onlyOf?: string): Promise<Held | null> {
    const what = read(call.data);
    if (what && goesAtOnce(what)) return null;
    let held: Held | null;
    try {
      held = await holds(onlyOf === undefined ? await everybody(at, call, what?.args) : [onlyOf]);
    } catch {
      held = 'unanswered';
    }
    if (held) return what && (await tightens(at, what)) ? null : held;
    return (await paysSomebody(at, what)) && (await stop.stopped()) ? 'stopped' : null;
  }

  return {
    protects,
    getsThrough,
    heldFor,
    /**
     * The look at what somebody takes with an allowance, out of another person's account. A wallet that they brought hands it in itself, so everybody is
     * asked here, as at the hand-in. Only whoever is known to have that wallet hears the answer: `unknown` says that they aren't, and nothing else.
     */
    async heldForTaker(at: Keeper & { readonly chainId: number }, call: Call): Promise<Held | 'unknown' | null> {
      const what = read(call.data);
      if (what?.name !== 'pay') return null;
      try {
        const [safe] = payment.parse(what.args);
        const { owner, daily: everyday } = ownKeys.parse(await ask(at, 'accountOf', [safe]));
        if (call.from === owner || call.from === everyday) return null;
        // As if that wallet owned the account: whoever showed it there counts too, and the owner's own people don't.
        const theirs = await peopleOf({ chainId: at.chainId, signer: call.from, account: { at: safe, owner: call.from } });
        if (!theirs.some((one) => same(one, call.by))) return 'unknown';
      } catch {
        return 'unanswered';
      }
      return heldFor(at, call);
    },
    /** Whether the wallet of this person gives nothing away now. When nobody can say it, that holds too. */
    isHeld: async (person: string): Promise<boolean> => (await holds([person])) !== null,
  };
}
export type WhileFrozen = ReturnType<typeof whileFrozen>;
