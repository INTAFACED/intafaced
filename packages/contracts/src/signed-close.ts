/**
 * What an owner's wallet signs when it closes a trade itself, without any key that could trade: one order that only closes, at once, and ends by itself
 * within minutes. The page holds it against what was reviewed, and the wallet we made holds it against this alone, so it may sign it while an account is
 * frozen. Null for anything else, also for the same order with one field more.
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
const message = z.strictObject({
  venue: z.string().min(1),
  owner: z.string(),
  subAccount: z.literal(''),
  signer: z.string(),
  signerRole: z.literal('owner'),
  kind: z.literal('place_order'),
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

export type SignedClose = z.output<typeof order> & { readonly venue: string };

export function signedClose(
  typed: { readonly domain: unknown; readonly types: unknown; readonly primaryType: unknown; readonly message: unknown },
  wallet: string,
): SignedClose | null {
  if (typed.primaryType !== 'Action' || !DOMAIN.safeParse(typed.domain).success || !typesFit(typed.types)) return null;
  const said = message.safeParse(typed.message);
  if (!said.success) return null;
  const { venue, owner, signer, payload } = said.data;
  if (![owner, signer].every((one) => one.toLowerCase() === wallet.toLowerCase())) return null;
  let read: unknown;
  try {
    read = JSON.parse(payload);
  } catch {
    return null;
  }
  const close = order.safeParse(read);
  return close.success ? { ...close.data, venue } : null;
}
