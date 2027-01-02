import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import type { ProtectedAccountCheck } from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { getAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import { checkCall, handIn, handInLimit, landed, lostItsPlace, signedCall, wrongWith } from './hand-in.js';
import { protectedAccountLook, type Keeper, type LookDeps } from './look.js';
import { callOf, isUrgent, whatIsOver, type Of, type OneSend, type SendNotes } from './sends.js';
import { vouching, type VouchStore } from './vouch.js';
import { keyOf, refusal, type KeyShown } from './warnings.js';
import type { NotWith, WhichWallet } from './which-wallet.js';
import type { Call, Held, WhileFrozen } from './while-frozen.js';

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
  readonly whichWallet: WhichWallet;
  readonly sends: SendNotes;
  /** Whether their everyday wallet pays nobody now, for another reason than a freeze. */
  readonly paysNobody: (userId: string) => Promise<boolean>;
  /** Coins for the fee of a key whose everyday wallet gives nothing now: what it has then, or null. Only on a practice network of ours. */
  readonly feeWhenStopped?: (userId: string, of: { chainId: number; key: Address; costs: bigint }) => Promise<bigint | null>;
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
  stopped: () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_stopped',
      'payments are stopped for everybody right now, so this wasn’t handed in.',
    ),
};

const NOT_WITH: Readonly<Record<NotWith, () => ReturnType<typeof refusal>>> = {
  'brought wallet': () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_brought_wallet',
      'only a wallet that we made for this person can be the everyday one for now, so this wasn’t handed in.',
    ),
  heir: () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_heir_later',
      'no wallet can own a protected account yet, so this wasn’t handed in.',
    ),
  unread: () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_wallet_unread',
      'nobody could say whose wallet this is, so this wasn’t handed in.',
    ),
};

const STAYS = {
  twin: () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_still_out',
      'the same thing was handed in before under another number and can still go through, so this wasn’t handed in.',
    ),
  'gave way': () =>
    refusal(
      'PRECONDITION_FAILED',
      'protocol.protected_account_gave_way',
      'a stop has taken its place since, so this wasn’t handed in again.',
    ),
} as const;

/** What somebody does with a protected account from the app. Every right is the contract’s: here is only reading, and handing on what was signed elsewhere. */
export function protectedAccountUse({
  places,
  open,
  since,
  vouches,
  whileFrozen,
  whichWallet,
  sends,
  paysNobody,
  feeWhenStopped,
  mayHandIn = handInLimit(),
}: UseDeps) {
  const { look, paidBy } = protectedAccountLook({ open, since });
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

  const ofNumber = async (of: Of, nonce: number) => (await sends.from(of, nonce)).filter((one) => one.nonce === nonce);
  /** Noted before it goes. `new`: it stands there since this very moment. Null: nobody could write down that it goes. */
  async function noted({ client }: Keeper, of: Of, one: OneSend): Promise<'new' | 'again' | null> {
    try {
      const verdict = await sends.note(of, one, one.urgent ? () => true : await whatIsOver(client, sends, { ...of, call: one.call }));
      if (verdict === 'twin' || verdict === 'gave way') throw new Refused(STAYS[verdict]());
      return verdict;
    } catch (err) {
      if (err instanceof Refused) throw err;
      // Nobody can say whether the same thing is still out there. A stop waits for no answer.
      if (one.urgent) return null;
      throw new Refused(
        refusal('BAD_REQUEST', 'protocol.protected_account_call_refused', 'what went before it can’t be read, so it wasn’t handed in.'),
      );
    }
  }

  /**
   * With enough for the next few times nobody is asked anything. The page asks the everyday wallet for the rest, and that one gives nothing away during
   * a freeze, nor while its person stopped payments. What protects them, and the way back, never waits for that. Whatever fails here changes nothing about the answer: the key can still have enough for this one.
   */
  async function withFee<T extends ProtectedAccountCheck>(at: Keeper & On, call: Call, now: T): Promise<T> {
    if (!feeWhenStopped || now.is !== 'good' || BigInt(now.has) >= BigInt(now.costs) * 7n) return now;
    try {
      if (!(await whileFrozen.getsThrough(at, call.data))) return now;
      if (!(await whileFrozen.isHeld(call.by)) && !(await paysNobody(call.by))) return now;
      const has = await feeWhenStopped(call.by, { chainId: at.chainId, key: call.from, costs: BigInt(now.costs) });
      return has === null ? now : { ...now, has: String(has) };
    } catch {
      return now;
    }
  }

  return {
    look: ({ chainId, account, tokens }: On & { account: string; tokens: string[] }) =>
      on(chainId, ({ keeper }) => look({ chainId, keeper, account: getAddress(account), known: addresses.parse(tokens) })),

    paid: ({ chainId, account, by, token, to, amount }: On & Readonly<Record<'account' | 'by' | 'token' | 'to' | 'amount', string>>) =>
      on(chainId, ({ keeper }) =>
        paidBy({
          chainId,
          keeper,
          account: getAddress(account),
          of: { by: getAddress(by), token: getAddress(token), to: getAddress(to), amount: String(BigInt(amount)) },
        }),
      ),

    held: ({ chainId, owner }: On & { owner: string }) =>
      on(chainId, async ({ client, keeper }) => {
        const ask = (functionName: string, of: string) => client.readContract({ address: keeper, abi, functionName, args: [of] });
        const ever = [...new Set(addresses.parse(await ask('heldBy', getAddress(owner))))].slice(-50);
        const owners = await Promise.all(ever.map(async (one) => z.object({ owner: z.string() }).parse(await ask('accountOf', one)).owner));
        return { accounts: ever.filter((_, i) => owners[i]?.toLowerCase() === owner.toLowerCase()) };
      }),

    /**
     * Of a freeze it says only what the person themselves did: anybody can try a call in the name of any address. What the owner did is said of what somebody
     * takes with an allowance, once it is known that they have the wallet which takes it.
     */
    check: (userId: string, { chainId, from, data }: On & { from: string; data: string }): Promise<ProtectedAccountCheck> =>
      on(chainId, async (at) => {
        const call = { by: userId, from: getAddress(from), data: hexOf(data) };
        const held = await whileFrozen.heldFor({ ...at, chainId }, call, userId);
        if (held) return { is: 'refused', why: held === 'unanswered' ? 'freeze unread' : held };
        const not = await whichWallet.against(at, call);
        if (not) return { is: 'refused', why: not === 'unread' ? 'wallet unread' : not };
        const of = { chainId, signer: call.from };
        const now = await checkCall(at, call, (nonce) => ofNumber(of, nonce));
        if (now.is !== 'good' || isUrgent(call.data)) return withFee({ ...at, chainId }, call, now);
        const taken = await whileFrozen.heldForTaker({ ...at, chainId }, call);
        if (taken) return { is: 'refused', why: taken === 'unknown' ? 'wallet unread' : taken === 'unanswered' ? 'freeze unread' : taken };
        const same = callOf(at.keeper, call.data);
        const over = await whatIsOver(at.client, sends, { ...of, call: same });
        const twin = (await sends.from(of, 0)).some((one) => one.call === same && one.nonce !== now.nonce && !over(one));
        return twin ? { is: 'refused', why: 'still out' } : withFee({ ...at, chainId }, call, now);
      }),

    /** Whether a call takes nothing out of protected money and loosens nothing. */
    tightens: ({ chainId, data }: On & { data: string }) => on(chainId, async (at) => whileFrozen.protects(at, hexOf(data))),

    /** For a wallet that we made: asked right before it hands anything in to this contract. */
    keptBack: (userId: string, { chainId, from, data }: On & { from: string; data: string }) =>
      on(chainId, async (at): Promise<Held | NotWith | null> => {
        const call = { by: userId, from: getAddress(from), data: hexOf(data) };
        return (await whileFrozen.heldFor({ ...at, chainId }, call)) ?? (await whichWallet.against(at, call));
      }),

    send: (userId: string, { chainId, signed }: On & { signed: string }) =>
      on(chainId, async ({ client, keeper }) => {
        const no = (why: string) => new Refused(refusal('BAD_REQUEST', 'protocol.protected_account_call_refused', `${why}.`));
        const raw = hexOf(signed);
        const wrong = await wrongWith(raw, chainId, keeper);
        if (wrong) throw no(wrong);
        const { from, data, one } = await signedCall(raw, keeper);
        // An answer of its own: that somebody is over the limit says nothing against a transaction that may be on its way already. Stops are counted apart.
        if (!mayHandIn(one.urgent ? `${userId} urgent` : userId, one.hash))
          throw new Refused(
            refusal(
              'TOO_MANY_REQUESTS',
              'protocol.protected_account_too_many',
              'so many were handed in within an hour that this one has to wait.',
            ),
          );
        const of = { chainId, signer: from };
        let note: Awaited<ReturnType<typeof noted>> = null;
        const sent = await handIn(client, raw, async () => {
          const not = await whichWallet.against({ client, keeper }, { by: userId, from, data });
          if (not) throw new Refused(NOT_WITH[not]());
          note = await noted({ client, keeper }, of, one);
          return whileFrozen.heldFor({ client, keeper, chainId }, { by: userId, from, data });
        }).catch(async (err: unknown) => {
          const lost = one.urgent && note === 'new' ? lostItsPlace(err) : null;
          if (lost === 'too low') {
            await sends.tooLow(of, one.hash).catch(() => undefined);
            throw new Refused(
              refusal(
                'PRECONDITION_FAILED',
                'protocol.protected_account_fee_too_low',
                'something else has its number and pays as much, so it needs a higher fee.',
              ),
            );
          }
          if (lost === 'over') throw no('its number is over');
          throw err;
        });
        // Only the try of this very call: the same one may have gone in before, or from another device.
        if (note !== null && ('held' in sent || 'refused' in sent)) await sends.forget(of, one.hash).catch(() => undefined);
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
