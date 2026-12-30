/**
 * What gets a person's money and say back from an exchange: money home, a key's say taken away, an order called off, and one that only makes a position
 * smaller. It is read in exactly what is signed. An order that an exchange signs only as a hash can't be read there, so it is none of these.
 */
import { hashTypedData, zeroAddress, type Address, type Hex } from 'viem';
import { z } from 'zod';

interface Asked {
  readonly primaryType: string;
  readonly domain: { readonly name?: string | undefined; readonly chainId?: unknown };
  readonly message: Readonly<Record<string, unknown>>;
}
type Fields = readonly { readonly name: string; readonly type: string }[];

/** The practice exchange. It signs under a name that no real one knows, with everything readable. */
const PRACTICE = 'INTAFACED Practice';
const ACTION: Fields = ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'].map((name) => ({
  name,
  type: 'string',
}));
const ends = { expiresAfter: z.string().optional() };
const word = z.string().min(1);
const OUT = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('sub_account_transfer'),
    direction: z.literal('out_of_sub_account'),
    subAccount: word,
    asset: word,
    amount: word,
    moveKey: word,
    ...ends,
  }),
  // Without a route of its own, which has a fee that somebody chose.
  z.strictObject({ kind: z.literal('withdraw'), asset: word, amount: word, destination: word, withdrawalKey: word, ...ends }),
  z.strictObject({ kind: z.literal('revoke_agent'), agentAddress: word, ...ends }),
  z.strictObject({ kind: z.literal('cancel_order'), symbol: word, clientOrderKey: word, ...ends }),
  z.strictObject({
    kind: z.literal('cancel_orders'),
    orders: z.array(z.strictObject({ symbol: word, venueClientOrderId: word })).min(1),
    ...ends,
  }),
  // The exchange itself holds such an order to what is open: it can close a position, and never open or turn one.
  z.looseObject({ kind: z.literal('place_order'), reduceOnly: z.literal(true) }),
]);
const sorted = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(sorted);
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, one]) => [key, sorted(one)]),
  );
};
const isMine = (at: unknown, wallet: Address): boolean => typeof at === 'string' && at.toLowerCase() === wallet.toLowerCase();

function leavesPractice(message: Asked['message'], wallet: Address): boolean {
  const { owner, signer, signerRole, kind, payload } = message;
  if (!isMine(owner, wallet) || !isMine(signer, wallet) || signerRole !== 'owner' || typeof payload !== 'string') return false;
  const intent: unknown = JSON.parse(payload);
  // Written in the one way the exchange writes it, so that nothing is in it twice.
  if (JSON.stringify(sorted(intent)) !== payload) return false;
  const out = OUT.safeParse(intent).data;
  return out !== undefined && out.kind === kind && (out.kind !== 'withdraw' || isMine(out.destination, wallet));
}

/** External: Hyperliquid's test network. Of what gets out, only these two are signed as what they are. Everything else there is a bare hash. */
const HYPERLIQUID = { name: 'HyperliquidSignTransaction', version: '1', chainId: 421_614, verifyingContract: zeroAddress } as const;
const HYPERLIQUID_OUT: Readonly<Record<string, { fields: Fields; isOut: (message: Asked['message'], wallet: Address) => boolean }>> = {
  'HyperliquidTransaction:Withdraw': {
    fields: [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'destination', type: 'string' },
      { name: 'amount', type: 'string' },
      { name: 'time', type: 'uint64' },
    ],
    isOut: ({ destination }, wallet) => isMine(destination, wallet),
  },
  // A key under a name is taken away by putting nobody there.
  'HyperliquidTransaction:ApproveAgent': {
    fields: [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'agentAddress', type: 'address' },
      { name: 'agentName', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ],
    isOut: ({ agentAddress, agentName }) => agentAddress === zeroAddress && typeof agentName === 'string' && agentName !== '',
  },
};

/** `digest`: the hash of what is signed. The same thing written by us has to have it too, so nothing can hide in how it was written. */
export function leavesExchange(
  { primaryType, domain, message }: Asked,
  { digest, wallet }: { readonly digest: Hex; readonly wallet: Address },
): boolean {
  const written = (fields: Fields, at: object): boolean =>
    hashTypedData({ domain: at, types: { [primaryType]: fields }, primaryType, message: { ...message } }) === digest;
  if (primaryType === 'Action')
    return (
      domain.name === PRACTICE &&
      written(ACTION, { name: PRACTICE, version: '1', chainId: Number(domain.chainId) }) &&
      leavesPractice(message, wallet)
    );
  const out = Object.hasOwn(HYPERLIQUID_OUT, primaryType) ? HYPERLIQUID_OUT[primaryType] : undefined;
  return out !== undefined && message.hyperliquidChain === 'Testnet' && out.isOut(message, wallet) && written(out.fields, HYPERLIQUID);
}
