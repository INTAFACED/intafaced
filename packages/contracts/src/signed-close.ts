/**
 * What an owner's wallet signs by itself, without any key that could trade: one order that only closes, at once, or that waiting orders are taken back.
 * Both end by themselves within minutes. The page holds it against what was reviewed, and the wallet we made holds it against this alone, so it may sign
 * it while an account is frozen. Null for anything else, also for the same with one field more.
 */
import { z } from 'zod';

/** The site the practice exchange signs under. No real exchange knows this name. */
const DOMAIN = z.strictObject({ name: z.literal('INTAFACED Practice'), version: z.literal('1'), chainId: z.number().int().positive() });
const FIELDS = 'venue,owner,subAccount,signer,signerRole,kind,payload,nonce';
const DOMAIN_FIELDS = 'string name,string version,uint256 chainId';
const above = z
  .string()
  .regex(/^(?:0|[1-9]\d{0,29})(?:\.\d{1,18})?$/)
  .refine((value) => /[1-9]/.test(value));
const order = z.strictObject({
  kind: z.literal('place_order'),
  symbol: z.string().regex(/^\S{1,64}$/),
  side: z.enum(['buy', 'sell']),
  type: z.enum(['limit', 'market']),
  amount: above,
  /** The worst price it may close at. */
  price: above,
  timeInForce: z.literal('IOC'),
  reduceOnly: z.literal(true),
  clientOrderKey: z.string().min(1),
  builderFee: z.strictObject({ builder: z.string(), feeBps: z.string() }).nullable(),
  label: z.string().nullish(),
  practiceCloseSpread: z.boolean().optional(),
  expiresAfter: z.string().regex(/^\d{13}$/),
});
const takeBack = z.strictObject({
  kind: z.literal('cancel_orders'),
  orders: z
    .array(z.strictObject({ symbol: z.string().regex(/^\S{1,64}$/), venueClientOrderId: z.string().regex(/^\S{1,80}$/) }))
    .min(1)
    .max(100),
  expiresAfter: z.string().regex(/^\d{13}$/),
});
const message = z.strictObject({
  venue: z.string().min(1),
  owner: z.string(),
  subAccount: z.literal(''),
  signer: z.string(),
  signerRole: z.literal('owner'),
  kind: z.enum(['place_order', 'cancel_orders']),
  payload: z.string(),
  nonce: z.string().regex(/^\d{1,16}$/),
});
const fieldsOf = (fields: unknown): string | null => {
  const read = z.array(z.strictObject({ name: z.string(), type: z.string() })).safeParse(fields);
  return read.success ? read.data.map(({ name, type }) => `${type} ${name}`).join(',') : null;
};
const typesFit = (types: unknown): boolean => {
  if (typeof types !== 'object' || types === null) return false;
  const all = Object.entries(types);
  return (
    Object.hasOwn(types, 'Action') &&
    all.every(([name, fields]) =>
      name === 'Action'
        ? fieldsOf(fields) ===
          FIELDS.split(',')
            .map((one) => `string ${one}`)
            .join(',')
        : name === 'EIP712Domain' && fieldsOf(fields) === DOMAIN_FIELDS,
    )
  );
};

type Typed = { readonly domain: unknown; readonly types: unknown; readonly primaryType: unknown; readonly message: unknown };
export type SignedClose = z.output<typeof order> & { readonly venue: string };
export type SignedTakeBack = z.output<typeof takeBack> & { readonly venue: string };

/** What the wallet itself says in its own name, on the account it owns. */
function saidBy(typed: Typed, wallet: string): { readonly venue: string; readonly kind: string; readonly says: unknown } | null {
  if (typed.primaryType !== 'Action' || !DOMAIN.safeParse(typed.domain).success || !typesFit(typed.types)) return null;
  const said = message.safeParse(typed.message);
  if (!said.success) return null;
  const { venue, owner, signer, kind, payload } = said.data;
  if (![owner, signer].every((one) => one.toLowerCase() === wallet.toLowerCase())) return null;
  try {
    return { venue, kind, says: JSON.parse(payload) };
  } catch {
    return null;
  }
}

export function signedClose(typed: Typed, wallet: string): SignedClose | null {
  const said = saidBy(typed, wallet);
  const close = said?.kind === 'place_order' ? order.safeParse(said.says) : null;
  return said && close?.success ? { ...close.data, venue: said.venue } : null;
}

/** Whether one of them is the stop of an open trade nobody can tell from the signature: our service holds that back (`assertStopKept`). */
export function signedTakeBack(typed: Typed, wallet: string): SignedTakeBack | null {
  const said = saidBy(typed, wallet);
  const back = said?.kind === 'cancel_orders' ? takeBack.safeParse(said.says) : null;
  return said && back?.success ? { ...back.data, venue: said.venue } : null;
}
