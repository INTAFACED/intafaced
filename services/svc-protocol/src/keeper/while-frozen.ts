import {
  freezeReader,
  FreezeUnanswered,
  signInReader,
  type FreezeReader,
  type PauseReader,
  type SignInReader,
} from '@intafaced/feature-kit';
import { decodeFunctionData, getAddress, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { Keeper } from './look.js';

const { abi } = loadArtifact('AccountKeeper');

/** Why a call stays here: its person froze their account, or nobody could say whether they did. */
export type Held = 'frozen' | 'unanswered';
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

/** They take nothing out and loosen nothing, or they are what friends and an heir do from their own side. */
const ALWAYS: ReadonlySet<string> = new Set(['make', 'alive', 'stop', 'recover', 'take', 'inherit']);
const address = z.string().transform((value) => getAddress(value));
const [onSafe, daily, limit, cap] = [
  z.tuple([address]).rest(z.unknown()),
  z.tuple([address, address]),
  z.tuple([address, address, z.object({ perDay: z.bigint(), perPayee: z.bigint() })]),
  z.tuple([address, address, address, z.bigint()]),
];
const perDayAndPayee = z.tuple([z.bigint(), z.bigint()]);
const perDayOfCap = z.tuple([z.bigint(), z.boolean()]);
const ownerOf = z.object({ owner: address });

const read = (data: Hex): { readonly name: string; readonly args: unknown } | null => {
  try {
    const { functionName, args } = decodeFunctionData({ abi, data });
    return { name: functionName, args };
  } catch {
    return null;
  }
};

/** Asked of nobody. No everyday wallet at all is what somebody does whose wallet was stolen. */
const goesAtOnce = ({ name, args }: { readonly name: string; readonly args: unknown }): boolean =>
  ALWAYS.has(name) || (name === 'setDaily' && daily.safeParse(args).data?.[1] === zeroAddress);

/**
 * While somebody has frozen their account, nothing of ours hands in a call that takes money out of their protected account or loosens it. Asked right
 * before a call goes to the network, and the answer is never kept. What tightens it goes at once and asks nobody. The contract knows nothing of a
 * freeze: whoever has a key and reaches the network without us is held by the contract's own rules alone.
 */
export function whileFrozen({ freeze, peopleOf }: FreezeDeps) {
  const ask = ({ client, keeper }: Keeper, functionName: string, args: readonly unknown[]) =>
    client.readContract({ address: keeper, abi, functionName, args });

  /** A limit that rises nowhere. One that can't be compared counts as one that does. */
  async function tightens(at: Keeper, { name, args }: { readonly name: string; readonly args: unknown }): Promise<boolean> {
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

  /** It takes nothing out and loosens nothing. */
  async function protects(at: Keeper, data: Hex): Promise<boolean> {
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

  async function everybody(at: Keeper & { readonly chainId: number }, { by, from }: Call, args: unknown): Promise<readonly string[]> {
    const safe = onSafe.safeParse(args).data?.[0];
    const owner = safe && ownerOf.parse(await ask(at, 'accountOf', [safe])).owner;
    const account = safe && owner && owner !== zeroAddress ? { at: safe, owner } : null;
    return [by, ...(await peopleOf({ chainId: at.chainId, signer: from, account }))];
  }

  return {
    protects,
    /** Whether the wallet of this person gives nothing away now. When nobody can say it, that holds too. */
    isHeld: async (person: string): Promise<boolean> => (await holds([person])) !== null,
    /** Null: it may go. `onlyOf`: asked of this person alone, for whoever only tries a call and has shown no key for it. */
    async heldFor(at: Keeper & { readonly chainId: number }, call: Call, onlyOf?: string): Promise<Held | null> {
      const what = read(call.data);
      if (what && goesAtOnce(what)) return null;
      let held: Held | null;
      try {
        held = await holds(onlyOf === undefined ? await everybody(at, call, what?.args) : [onlyOf]);
      } catch {
        held = 'unanswered';
      }
      return held && what && (await tightens(at, what)) ? null : held;
    },
  };
}
export type WhileFrozen = ReturnType<typeof whileFrozen>;
