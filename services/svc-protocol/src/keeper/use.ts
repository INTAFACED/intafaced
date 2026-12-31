import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import type { ProtectedAccountCheck } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { getAddress, keccak256, type Hex } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { checkCall, handIn, handInLimit, landed, signedCall, wrongWith } from './hand-in.js';
import { protectedAccountLook, type Keeper, type LookDeps } from './look.js';
import { vouching, type VouchStore } from './vouch.js';
import { keyOf, refusal, type KeyShown } from './warnings.js';
import type { Held, WhileFrozen } from './while-frozen.js';

const { abi } = loadArtifact('AccountKeeper');
const isHex = (value: string): value is Hex => /^0x[0-9a-fA-F]*$/.test(value);
const hexOf = (value: string): Hex => {
  if (!isHex(value)) throw refusal('BAD_REQUEST', 'protocol.protected_account_call_refused', 'that isn’t a call.');
  return value;
};
const addresses = z.array(z.string().transform((value) => getAddress(value)));

export interface UseDeps extends LookDeps {
  readonly places: () => Promise<readonly ProtectedAccountPlace[]>;
  readonly vouches: VouchStore;
  /** `hash`: of the signed transaction, so that the same one again counts once. */
  readonly mayHandIn?: (userId: string, hash: string) => boolean;
  readonly whileFrozen: WhileFrozen;
}
type On = { chainId: number };
type Asked = On & { account: string; newOwner: string; overrules: boolean; deadline: number };
const askedOf = ({ chainId, account, newOwner, overrules, deadline }: Asked) => ({
  chainId,
  account: getAddress(account),
  newOwner: getAddress(newOwner),
  overrules,
  deadline,
});

const HELD: Readonly<Record<Held, () => ReturnType<typeof refusal>>> = {
  frozen: () => refusal('PRECONDITION_FAILED', 'protocol.protected_account_frozen', 'the account is frozen, so this wasn’t handed in.'),
  unanswered: () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_freeze_unread',
      'nobody could say whether the account is frozen, so this wasn’t handed in.',
    ),
};

/** What somebody does with a protected account from the app. Every right is the contract’s: here is only reading, and handing on what was signed elsewhere. */
export function protectedAccountUse({ places, open, since, vouches, whileFrozen, mayHandIn = handInLimit() }: UseDeps) {
  const look = protectedAccountLook({ open, since });
  const guardians = vouching(vouches);

  /** Only where the contract is the one this build knows. A node that fails says nothing about the account, and this says so. */
  async function on<T>(chainId: number, work: (at: Keeper) => Promise<T>): Promise<T> {
    const place = (await places()).find((one) => one.chainId === chainId);
    if (place?.state === 'ready') {
      try {
        return await work({ client: open(chainId), keeper: getAddress(place.keeper) });
      } catch (err) {
        if (err instanceof Refused) throw err.said;
      }
    }
    throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_unavailable', 'protected accounts can’t be read there now.');
  }

  return {
    look: ({ chainId, account, tokens }: On & { account: string; tokens: string[] }) =>
      on(chainId, ({ keeper }) => look({ chainId, keeper, account: getAddress(account), known: addresses.parse(tokens) })),

    held: ({ chainId, owner }: On & { owner: string }) =>
      on(chainId, async ({ client, keeper }) => {
        const ask = (functionName: string, of: string) => client.readContract({ address: keeper, abi, functionName, args: [of] });
        const ever = [...new Set(addresses.parse(await ask('heldBy', getAddress(owner))))].slice(-50);
        const owners = await Promise.all(ever.map(async (one) => z.object({ owner: z.string() }).parse(await ask('accountOf', one)).owner));
        return { accounts: ever.filter((_, i) => owners[i]?.toLowerCase() === owner.toLowerCase()) };
      }),

    /** Of a freeze it says only what the person themselves did: anybody can try a call in the name of any address. */
    check: (userId: string, { chainId, from, data }: On & { from: string; data: string }): Promise<ProtectedAccountCheck> =>
      on(chainId, async (at) => {
        const call = { by: userId, from: getAddress(from), data: hexOf(data) };
        const held = await whileFrozen.heldFor({ ...at, chainId }, call, userId);
        return held ? { is: 'refused', why: held === 'frozen' ? 'frozen' : 'freeze unread' } : checkCall(at, call.from, call.data);
      }),

    /** For a wallet of ours that signs and sends by itself: asked right before it does. */
    keptBack: (userId: string, { chainId, from, data }: On & { from: string; data: string }) =>
      on(chainId, (at) => whileFrozen.heldFor({ ...at, chainId }, { by: userId, from: getAddress(from), data: hexOf(data) })),

    send: (userId: string, { chainId, signed }: On & { signed: string }) =>
      on(chainId, async ({ client, keeper }) => {
        const no = (why: string) => new Refused(refusal('BAD_REQUEST', 'protocol.protected_account_call_refused', `${why}.`));
        const raw = hexOf(signed);
        const wrong = await wrongWith(raw, chainId, keeper);
        if (wrong) throw no(wrong);
        // An answer of its own: that somebody is over the limit says nothing against a transaction that may be on its way already.
        if (!mayHandIn(userId, keccak256(raw)))
          throw new Refused(
            refusal(
              'TOO_MANY_REQUESTS',
              'protocol.protected_account_too_many',
              'so many were handed in within an hour that this one has to wait.',
            ),
          );
        const sent = await handIn(client, raw, async () =>
          whileFrozen.heldFor({ client, keeper, chainId }, { by: userId, ...(await signedCall(raw)) }),
        );
        if ('held' in sent) throw new Refused(HELD[sent.held]());
        if ('refused' in sent) throw no(sent.refused);
        return sent;
      }),

    landed: ({ chainId, hash }: On & { hash: string }) => on(chainId, async ({ client }) => ({ state: await landed(client, hexOf(hash)) })),

    vouched: (asked: Asked) =>
      on(asked.chainId, async (at) => {
        const { signatures, ...rest } = await guardians.vouched(at, askedOf(asked));
        return { ...rest, signatures: [...signatures] };
      }),

    /** Only for whoever holds that key: that somebody is asking to be brought back is theirs to tell. */
    asking: (userId: string, { chainId, shown }: On & { shown: KeyShown }) =>
      on(chainId, async (at) => {
        const key = await keyOf(shown, { chainId, keeper: at.keeper, person: userId });
        return { requests: key ? [...(await guardians.asking(at, chainId, key))] : [] };
      }),

    vouch: (asked: Asked & { signer: string; signature: string }) =>
      on(asked.chainId, async (at) => {
        const vouch = { signer: getAddress(asked.signer), signature: hexOf(asked.signature) };
        const now = await guardians.vouch(at, askedOf(asked), vouch);
        if (!now)
          throw new Refused(
            refusal('FORBIDDEN', 'protocol.protected_account_not_a_guardian', 'this isn’t what a guardian of that account signs now.'),
          );
        return { ...now, signatures: [...now.signatures] };
      }),
  };
}

/** Our own answer on its way out, told apart from a node that failed. */
class Refused extends Error {
  constructor(readonly said: ReturnType<typeof refusal>) {
    super(said.message);
  }
}
