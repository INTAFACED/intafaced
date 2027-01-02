/**
 * What an owner's wallet signs by itself, without any key that could trade: one order that only closes, at once, that waiting orders are taken back, or that
 * a loan on its own coins is paid back. Each ends by itself within minutes. The page holds it against what was reviewed, and the wallet we made holds it against this alone, so it may sign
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
/** How often the loan had changed when they read it. Has it changed since, the exchange says no: what was signed for one loan never reaches a later one. */
const changes = z.number().int().nonnegative();
const payBack = z.strictObject({
  kind: z.literal('repay'),
  asset: z.literal('USDC'),
  amount: above,
  moveKey: z.string().min(1),
  changes,
  expiresAfter: z.string().regex(/^\d{13}$/),
});
const borrow = z.strictObject({
  kind: z.literal('borrow'),
  asset: z.literal('USDC'),
  amount: above,
  /** Zero: what stands behind the loan already is enough for this too. */
  behind: z.strictObject({ asset: z.string().regex(/^\S{1,16}$/), amount: z.string().regex(/^(?:0|[1-9]\d{0,29})(?:\.\d{1,18})?$/) }),
  moveKey: z.string().min(1),
  changes,
  expiresAfter: z.string().regex(/^\d{13}$/),
});
const message = z.strictObject({
  venue: z.string().min(1),
  owner: z.string(),
  subAccount: z.literal(''),
  signer: z.string(),
  signerRole: z.literal('owner'),
  kind: z.enum(['place_order', 'cancel_orders', 'repay', 'borrow']),
  payload: z.string(),
  nonce: z.string().regex(/^\d{1,16}$/),
});
/** The same for an account of the same owner beside the main one, where a copy or an idea of theirs trades. */
const beside = message.extend({ subAccount: z.string().regex(/^0x[0-9a-fA-F]{40}$/) });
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
/** `chainId`, `nonce`: where it was signed for, and when it was made, in milliseconds. */
export type SignedPayBack = z.output<typeof payBack> & { readonly venue: string; readonly chainId: number; readonly nonce: string };

/** What the wallet itself says in its own name, on the account it owns. `on`: the main one, unless said otherwise. */
function saidBy(
  typed: Typed,
  wallet: string,
  on: typeof message | typeof beside = message,
): { readonly venue: string; readonly subAccount: string; readonly kind: string; readonly nonce: string; readonly says: unknown } | null {
  if (typed.primaryType !== 'Action' || !DOMAIN.safeParse(typed.domain).success || !typesFit(typed.types)) return null;
  const said = on.safeParse(typed.message);
  if (!said.success) return null;
  const { venue, owner, subAccount, signer, kind, payload, nonce } = said.data;
  if (![owner, signer].every((one) => one.toLowerCase() === wallet.toLowerCase())) return null;
  try {
    return { venue, subAccount, kind, nonce, says: JSON.parse(payload) };
  } catch {
    return null;
  }
}

export function signedClose(typed: Typed, wallet: string): SignedClose | null {
  const said = saidBy(typed, wallet);
  const close = said?.kind === 'place_order' ? order.safeParse(said.says) : null;
  return said && close?.success ? { ...close.data, venue: said.venue } : null;
}

/**
 * The same order on an account beside the main one: what a copy or an idea held when it ended. Only this one is known there. No order is taken back (it
 * could be the stop of what is open) and no money is moved.
 */
export function signedCloseBeside(typed: Typed, wallet: string): (SignedClose & { readonly subAccount: string }) | null {
  const said = saidBy(typed, wallet, beside);
  const close = said?.kind === 'place_order' ? order.safeParse(said.says) : null;
  return said && close?.success ? { ...close.data, venue: said.venue, subAccount: said.subAccount } : null;
}

/** Whether one of them is the stop of an open trade nobody can tell from the signature: our service holds that back (`assertStopKept`). */
export function signedTakeBack(typed: Typed, wallet: string): SignedTakeBack | null {
  const said = saidBy(typed, wallet);
  const back = said?.kind === 'cancel_orders' ? takeBack.safeParse(said.says) : null;
  return said && back?.success ? { ...back.data, venue: said.venue } : null;
}

/** No money leaves the account by it: the debt gets smaller, and the coins behind it come free there. */
export function signedPayBack(typed: Typed, wallet: string): SignedPayBack | null {
  const said = saidBy(typed, wallet);
  const [paid, at] = [payBack.safeParse(said?.says), DOMAIN.safeParse(typed.domain)];
  if (said?.kind !== 'repay' || !paid.success || !at.success) return null;
  return { ...paid.data, venue: said.venue, chainId: at.data.chainId, nonce: said.nonce };
}

export type SignedBorrow = z.output<typeof borrow> & { readonly venue: string };
/** Only the page asks this, before it hands the words to the wallet. While an account is frozen no wallet signs a new loan. */
export function signedBorrow(typed: Typed, wallet: string): SignedBorrow | null {
  const said = saidBy(typed, wallet);
  const lent = said?.kind === 'borrow' ? borrow.safeParse(said.says) : null;
  return said && lent?.success ? { ...lent.data, venue: said.venue } : null;
}
