import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import { decodeFunctionData, getAddress, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { Keeper } from './look.js';

const { abi } = loadArtifact('AccountKeeper');

/** What a protected account can go with besides the wallet we made and the main key. */
export type Lets = NonNullable<Extract<ProtectedAccountPlace, { state: 'ready' }>['lets']>[number];
/**
 * What is open today. The page reads it from here too, so the two can't disagree. Whoever opens one shows first, with that kind of wallet, that what it
 * sends goes out once whatever the network does, and that a stop gets past everything that hangs in it.
 */
export const OPEN_NOW: readonly Lets[] = ['heir'];

/** Why a call stays here: it would go with a wallet that isn't open for that yet, or nobody could say whose wallet it is. */
export type NotWith = Lets | 'unread';
export interface WalletDeps {
  readonly open?: readonly Lets[];
  /** The wallets of this person that we made and that send through us. */
  readonly made: (userId: string) => Promise<readonly string[]>;
  /** Every wallet this person is known to hold. */
  readonly all: (userId: string) => Promise<readonly string[]>;
}

/** A call can land that much later than it is asked for, and by then a claim may have run out. */
const LANDS_S = 3_600n;
const address = z.string().transform((value) => getAddress(value));
const start = z.object({ daily: address });
const accountSaid = z.object({ next: address, byGuardians: z.boolean(), frozenUntil: z.coerce.bigint(), heir: address });
const has = (all: readonly string[], one: Address): boolean => all.some((x) => x.toLowerCase() === one.toLowerCase());

interface Called {
  readonly name: string;
  readonly args: readonly unknown[];
}
const read = (data: Hex): Called | null => {
  try {
    const { functionName, args } = decodeFunctionData({ abi, data });
    return { name: functionName, args: args ?? [] };
  } catch {
    return null;
  }
};

/**
 * Asked before a call goes to the network: does it make a wallet the everyday one, or the owner, that can't be that yet? Nothing that stops, switches off,
 * pays, or brings somebody back with a new main key is ever held up here.
 */
export function whichWallet({ open = OPEN_NOW, made, all }: WalletDeps) {
  /** The everyday wallet that the call names. Null: it names none. */
  const names = (what: string, args: readonly unknown[]): Address | null => {
    const daily =
      what === 'make' || what === 'makeWith'
        ? start.parse(args[0]).daily
        : what === 'take'
          ? start.parse(args[1]).daily
          : what === 'setDaily' || what === 'setDailyWith'
            ? address.parse(args[1])
            : zeroAddress;
    return daily === zeroAddress ? null : daily;
  };
  /** Whether a wallet owns the account from then on, and no main key. */
  async function owns(
    { client, keeper }: Keeper,
    { name: what, args }: Called,
    who: { readonly by: string; readonly from: Address },
  ): Promise<boolean> {
    if (what === 'inherit') return true;
    if (what === 'make' || what === 'makeWith' || what === 'accept') return has(await all(who.by), who.from);
    if (what !== 'take') return false;
    const [now, said] = await Promise.all([
      client.getBlock(),
      client
        .readContract({ address: keeper, abi, functionName: 'accountOf', args: [address.parse(args[0])] })
        .then((one) => accountSaid.parse(one)),
    ]);
    // Whoever the friends named takes it with a new main key, also where the same address is the heir. Only while that claim stands: the contract keeps
    // the name of one that ran out, and from then on it lets the heir in as the heir. Right before that the call can still land after it.
    const named = said.byGuardians && now.timestamp < said.frozenUntil && said.next === who.from;
    if (said.heir === who.from && !(named && now.timestamp + LANDS_S < said.frozenUntil)) return true;
    if (!named) return false;
    // Friends can name a wallet too, and then it is one. While nobody can say that, the way back isn't held up.
    const known = await all(who.by).catch(() => null);
    return known !== null && has(known, who.from);
  }
  return {
    async against(at: Keeper, call: { readonly by: string; readonly from: Address; readonly data: Hex }): Promise<NotWith | null> {
      const what = read(call.data);
      if (!what) return null;
      try {
        const daily = names(what.name, what.args);
        if (daily && !open.includes('brought wallet') && !has(await made(call.by), daily)) return 'brought wallet';
        const from = getAddress(call.from);
        if (open.includes('heir') && open.includes('brought wallet')) return null;
        if (!(await owns(at, what, { by: call.by, from }))) return null;
        if (!open.includes('heir')) return 'heir';
        return has(await made(call.by), from) ? null : 'brought wallet';
      } catch {
        return 'unread';
      }
    },
  };
}
export type WhichWallet = ReturnType<typeof whichWallet>;
