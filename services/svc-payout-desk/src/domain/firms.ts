import { randomBytes } from 'node:crypto';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { Firm, KeyInfo } from '@intafaced/payout-desk-contract';
import { isNobodys } from '@intafaced/personal-pay-vault/nobodys';
import { getAddress, hashMessage, type Address, type Hex } from 'viem';
import { createSiweMessage } from 'viem/siwe';
import type { App } from '../app.js';
import { onChain, ownSignature } from '../chain/chain.js';
import { CHAIN } from '../chain/network.js';
import { Refusal } from '../errors.js';
import { useAccount, type Account } from './accounts.js';
import { countCaller } from './callers.js';
import { newFirmKey, newId, sha256 } from '../ids.js';
import { jsonOf, one, transact, type Db } from '../store/db.js';
import { CHECKSUM_WRONG, clean, readAddress } from './list.js';
import { settle } from './settle.js';
import { sure, hexOf, lowerHex } from '@intafaced/feature-kit';

const SIGN_IN_MINUTES = 10;
const SESSION_HOURS = 12;

export interface FirmRow {
  id: string;
  wallet: Address;
  wallet_kind: 'key' | 'safe';
  /** An ordinary wallet. Whose a signature is, is computed here, and no node has a say in it. */
  signs_itself: boolean;
  name: string;
  second_approver: Address | null;
  max_per_person: string | null;
  max_per_payout: string | null;
}
const amountOrNull = (text: string | null) => (text === null ? null : formatAmount(parseAmount(text)));
export const firmView = (f: FirmRow): Firm => ({
  id: f.id,
  name: f.name,
  wallet: getAddress(f.wallet),
  walletKind: f.wallet_kind,
  secondApprover: f.second_approver === null ? null : getAddress(f.second_approver),
  maxPerPerson: amountOrNull(f.max_per_person),
  maxPerPayout: amountOrNull(f.max_per_payout),
});
export const firmById = async (db: Db, id: string): Promise<FirmRow> =>
  one(await db<FirmRow[]>`SELECT * FROM firms WHERE id = ${id}`, `firm ${id}`);

export const walletAllowed = (app: App, wallet: Address): boolean =>
  wallet !== app.chain.contract && !isNobodys(wallet, { token: app.chain.dollar.address });

export interface NewSettings {
  readonly name: string;
  readonly secondApprover: Address | null;
  readonly maxPerPerson: string | null;
  readonly maxPerPayout: string | null;
}
const limitText = (amount: string | null) => (amount === null ? 'no limit of its own' : `${amount} USDC`);
/** What the wallet shows and signs. It names the action and every new value, so a signature can do nothing but this. */
const statementOf = (wallet: Address, s: NewSettings | null): string =>
  (s === null
    ? `Sign in to the payout desk of ${getAddress(wallet)}. This changes nothing and moves no money.`
    : `Change the settings of the payout desk of ${getAddress(wallet)}. Second approver: ${s.secondApprover === null ? 'NONE' : getAddress(s.secondApprover)}. ` +
      `Most for one person: ${limitText(s.maxPerPerson)}. Most for one payout: ${limitText(s.maxPerPayout)}. Name: "${s.name}". This moves no money.`) +
  ' Test network only.';

/** Refuses what no firm could have. What depends on the firm itself is asked again when the signature comes back. */
function readSettings(app: App, { wallet, isSafe, input }: { wallet: Address; isSafe: boolean; input: NewSettings }): NewSettings {
  const second = input.secondApprover ? lowerHex(input.secondApprover) : undefined;
  if ([input.maxPerPerson, input.maxPerPayout].some((text) => text !== null && parseAmount(text) === 0n))
    throw new Refusal('payout_desk.limit_is_zero', 'A limit of zero would stop every payout. Leave it empty for no limit of your own.');
  if (input.secondApprover !== null && readAddress(input.secondApprover) === null)
    throw new Refusal('payout_desk.second_approver_not_allowed', `Second approver: ${CHECKSUM_WRONG}`);
  if (second !== undefined && isSafe)
    throw new Refusal(
      'payout_desk.second_approver_not_allowed',
      'This firm pays from a Safe. The Safe itself says how many owners must sign.',
    );
  if (second !== undefined && (second === wallet || !walletAllowed(app, second)))
    throw new Refusal('payout_desk.second_approver_not_allowed', 'The second approver must be another person with another wallet.');
  return { ...input, name: clean(input.name).replace(/"/g, "'") || 'No name', secondApprover: second ?? null };
}

/**
 * A message for the wallet to sign (EIP-4361). Kept as sent, with what it is for, so what comes back must be exactly this one, once,
 * and can only do what it says.
 */
export async function startSignIn(
  app: App,
  caller: string,
  { signer, safe, change }: { signer: Address; safe: Address | null; change: NewSettings | null },
): Promise<{ message: string; expiresAt: string }> {
  await transact(app.sql, (tx) => countCaller(app, { tx, caller, what: 'sign_in' }));
  const wallet = safe ?? signer;
  if (!walletAllowed(app, signer) || !walletAllowed(app, wallet))
    throw new Refusal('payout_desk.wallet_not_allowed', 'This address cannot be a firm.');
  if (safe !== null) {
    const found = await onChain(app.chain.safe(safe, true));
    if (!found?.owners.includes(signer)) throw new Refusal('payout_desk.not_a_safe_owner', 'This wallet is not an owner of that Safe.');
  }
  const settings = change && readSettings(app, { wallet, isSafe: safe !== null, input: change });
  const site = new URL(app.settings.publicUrl);
  const nonce = randomBytes(16).toString('hex');
  const issuedAt = new Date();
  const expirationTime = new Date(issuedAt.getTime() + SIGN_IN_MINUTES * 60_000);
  const message = createSiweMessage({
    domain: site.host,
    address: getAddress(signer),
    statement: statementOf(wallet, settings),
    uri: site.origin,
    version: '1',
    chainId: CHAIN.id,
    nonce,
    issuedAt,
    expirationTime,
  });
  await transact(app.sql, async (tx) => {
    await tx`DELETE FROM sign_ins WHERE expires_at < now() - interval '1 day'`;
    await tx`
      INSERT INTO sign_ins (nonce, signer, wallet, message, settings, expires_at)
      VALUES (${nonce}, ${signer}, ${wallet}, ${message}, ${settings === null ? null : jsonOf(tx, settings)}, ${expirationTime})`;
  });
  return { message, expiresAt: expirationTime.toISOString() };
}

const signInInvalid = () => new Refusal('payout_desk.sign_in_invalid', 'This sign-in is not valid, too old or already used. Start again.');
/**
 * Asked with the firm's row locked. `signedIn` looks before that, and the wallet may have taken its desk back since. Then only a signature
 * that was computed here counts, and none that a node called good.
 */
function mustSignItself(firm: FirmRow, kind: FirmRow['wallet_kind'], computed: boolean): void {
  if (firm.signs_itself && kind === 'key' && !computed) throw signInInvalid();
}

/** A desk that the whole Safe opened cannot be taken over by one of its owners, and the other way round. */
const otherWay = () =>
  new Refusal(
    'payout_desk.sign_in_invalid',
    'This desk was opened in another way: by the wallet itself, or by an owner of a Safe. Sign in in the same way.',
  );
const wrongPurpose = () => new Refusal('payout_desk.sign_in_invalid', 'This signature is for something else. Start again.');

interface SignedIn {
  readonly signer: Address;
  readonly wallet: Address;
  readonly kind: 'key' | 'safe';
  /** The signature was computed here, so the signer is an ordinary wallet. */
  readonly computed: boolean;
  readonly settings: NewSettings | null;
  readonly use: (tx: Db) => Promise<void>;
}
/**
 * Checks the signature first, then uses the message up in the caller's transaction, so a failed request does not burn it. A node is asked
 * about a signature only when nothing says yet that the wallet is an ordinary one: otherwise one that calls it a contract and says "good"
 * could let anybody in.
 */
async function signedIn(app: App, message: string, signature: Hex): Promise<SignedIn> {
  const [row] = await app.sql<{ nonce: string; signer: Address; wallet: Address; settings: NewSettings | null }[]>`
    SELECT nonce, signer, wallet, settings FROM sign_ins WHERE message = ${message} AND used_at IS NULL AND expires_at > now()`;
  if (!row) throw signInInvalid();
  const bySafeOwner = row.wallet !== row.signer;
  const hash = hashMessage(message);
  const computed = (await ownSignature(row.signer, hash, signature)) !== null;
  if (!computed) {
    const [known] = await app.sql<{ signs_itself: boolean }[]>`SELECT signs_itself FROM firms WHERE wallet = ${row.wallet}`;
    // An owner of a Safe approves with an ordinary wallet as well.
    if (bySafeOwner || known?.signs_itself || (await onChain(app.chain.acceptSignature(row.signer, hash, signature))) === null)
      throw signInInvalid();
  }
  // Ownership is asked again: an owner may have been removed between the two requests.
  if (bySafeOwner && !(await onChain(app.chain.safe(row.wallet, true)))?.owners.includes(row.signer)) throw signInInvalid();
  return {
    signer: row.signer,
    wallet: row.wallet,
    kind: bySafeOwner ? 'safe' : 'key',
    computed: computed && !bySafeOwner,
    settings: row.settings,
    use: async (tx) => {
      const [used] = await tx`UPDATE sign_ins SET used_at = now() WHERE nonce = ${row.nonce} AND used_at IS NULL RETURNING nonce`;
      if (!used) throw signInInvalid();
    },
  };
}

/**
 * This desk was opened on the word of a node that the wallet is a contract or a Safe, and it is none: nobody can compute a signature for a
 * contract. So it was somebody else, and nothing of what they left was ever the wallet's own wish. Their keys and webhooks end, the settings are empty
 * again, and what is not on its way or paid is withdrawn. All of it once: from now on only the wallet's own signature counts.
 */
async function takeBack(app: App, { tx, firmRow: { id }, name }: { tx: Db; firmRow: FirmRow; name: string }): Promise<FirmRow> {
  const rows = await tx<FirmRow[]>`
    UPDATE firms SET signs_itself = true, wallet_kind = 'key', name = ${name}, second_approver = NULL, max_per_person = NULL, max_per_payout = NULL
    WHERE id = ${id} RETURNING *`;
  await tx`UPDATE firm_keys SET revoked_at = now() WHERE firm_id = ${id} AND revoked_at IS NULL`;
  await tx`UPDATE webhook_endpoints SET removed_at = now() WHERE firm_id = ${id} AND removed_at IS NULL`;
  const open = await tx<{ id: string }[]>`
    SELECT id FROM payouts WHERE firm_id = ${id} AND withdrawn_at IS NULL AND state IN ('draft', 'awaiting_approval', 'approved', 'expired')
    ORDER BY id FOR UPDATE`;
  const ids = open.map((p) => p.id);
  await tx`UPDATE payouts SET withdrawn_at = now() WHERE id = ANY(${ids}::uuid[])`;
  await settle(app, tx, { ids, atOnce: true });
  app.log.warn({ firm: id, payouts: ids.length }, 'a desk that somebody else had opened went back to its wallet');
  return one(rows, 'firm');
}

/** `account`: who the front door says is signed in. It counts only for a new desk: after that the wallet alone opens it. */
export async function openFirm(
  app: App,
  { caller, account, input }: { caller: string; account: Account | null; input: { name: string; message: string; signature: string } },
) {
  await transact(app.sql, (tx) => countCaller(app, { tx, caller, what: 'sign_in' }));
  const { signer, wallet, kind, computed, settings, use } = await signedIn(app, input.message, hexOf(input.signature));
  if (settings !== null) throw wrongPurpose();
  return transact(app.sql, async (tx) => {
    await use(tx);
    const [known] = await tx`SELECT 1 FROM firms WHERE wallet = ${wallet}`;
    const owner = known || !app.settings.accountsOnly ? null : await useAccount(tx, account);
    const [created] = await tx<{ id: string }[]>`
      INSERT INTO firms (id, wallet, wallet_kind, signs_itself, name, account_id)
      VALUES (${newId()}, ${wallet}, ${kind}, ${computed}, ${clean(input.name) || 'No name'}, ${owner})
      ON CONFLICT (wallet) DO NOTHING RETURNING id`;
    // Refused, nothing of this stays: neither the desk nor that the message was used.
    if (created) await countCaller(app, { tx, caller, what: 'new_desk' });
    const firm = one(await tx<FirmRow[]>`SELECT * FROM firms WHERE wallet = ${wallet} FOR NO KEY UPDATE`, 'firm');
    mustSignItself(firm, kind, computed);
    const own = computed && !firm.signs_itself ? await takeBack(app, { tx, firmRow: firm, name: clean(input.name) || 'No name' }) : firm;
    if (own.wallet_kind !== kind) throw otherWay();
    const sessionKey = newFirmKey();
    await tx`
      INSERT INTO firm_keys (id, firm_id, key_hash, ending, scope, made_by, expires_at)
      VALUES (${newId()}, ${firm.id}, ${sha256(sessionKey)}, ${sessionKey.slice(-4)}, 'session', ${signer}, now() + ${SESSION_HOURS} * interval '1 hour')`;
    return { firm: firmView(own), created: created !== undefined, sessionKey };
  });
}

/** Sets exactly what the signed message says. What the request itself says does not matter: there is nothing in it but the signature. */
export async function changeSettings(app: App, caller: string, input: { message: string; signature: string }): Promise<Firm> {
  await transact(app.sql, (tx) => countCaller(app, { tx, caller, what: 'sign_in' }));
  const { wallet, kind, computed, settings, use } = await signedIn(app, input.message, hexOf(input.signature));
  if (settings === null) throw wrongPurpose();
  return transact(app.sql, async (tx) => {
    const [firm] = await tx<FirmRow[]>`SELECT * FROM firms WHERE wallet = ${wallet} FOR NO KEY UPDATE`;
    if (!firm) throw new Refusal('payout_desk.firm_not_found', 'This wallet has no payout desk yet. Sign in first.');
    mustSignItself(firm, kind, computed);
    const own = computed && !firm.signs_itself ? await takeBack(app, { tx, firmRow: firm, name: settings.name }) : firm;
    if (own.wallet_kind !== kind) throw otherWay();
    readSettings(app, { wallet, isSafe: kind === 'safe', input: settings });
    await use(tx);
    const [now] = await tx<FirmRow[]>`
      UPDATE firms SET name = ${settings.name}, second_approver = ${settings.secondApprover}, max_per_person = ${settings.maxPerPerson},
        max_per_payout = ${settings.maxPerPayout} WHERE id = ${firm.id} RETURNING *`;
    return firmView(sure(now));
  });
}

/** Whoever acts for a firm: with a key of it, or as the account that opened it in the app. */
export interface Holder {
  readonly firmId: string;
  /** Null: no key, but `account`. */
  readonly keyId: string | null;
  /** A key that may only add payouts and read those. */
  readonly onlyPrepare: boolean;
  /** Who is signed in. Null: nobody is asked for it, the key counts. */
  readonly account: string | null;
}
export interface KeyHolder extends Holder {
  readonly keyId: string;
  readonly account: null;
  /** Set only by a sign-in with the wallet, for the twelve hours it lasts. */
  readonly signedInBy: Address | null;
  /** The wallet whose sign-in the key goes back to. */
  readonly madeBy: Address;
  readonly scope: 'session' | 'full' | 'prepare';
  readonly expiresAt: Date;
}

type KeyRow = {
  id: string;
  firm_id: string;
  scope: KeyHolder['scope'];
  expires_at: Date;
  made_by: Address;
  wallet: Address;
  wallet_kind: FirmRow['wallet_kind'];
};
/**
 * True only when the Safe itself names its owners, twice, and this one is not among them. A firm that opened as a Safe stays one, so
 * "no Safe there" is an odd answer of a node and says nothing, like no answer at all. Keys cannot move money, so then they go on.
 */
async function isRemoved(app: App, wallet: Address, owner: Address): Promise<boolean> {
  for (const fresh of [false, true]) {
    const safe = await app.chain.safe(wallet, fresh).catch(() => null);
    if (safe === null || safe.owners.includes(owner)) return false;
  }
  return true;
}

const keyInvalid = () => new Refusal('payout_desk.key_invalid', 'The key is missing, wrong, revoked or too old. Sign in again.');

/** The firm behind a key. */
export async function holderOf(app: App, given: string | undefined): Promise<KeyHolder> {
  const key = /^pdk_test_[A-Za-z0-9_-]{43}$/.exec(given ?? '')?.[0];
  const [row] = key
    ? await app.sql<KeyRow[]>`
        SELECT k.id, k.firm_id, k.scope, k.expires_at, k.made_by, f.wallet, f.wallet_kind FROM firm_keys k JOIN firms f ON f.id = k.firm_id
        WHERE k.key_hash = ${sha256(key)} AND k.revoked_at IS NULL AND k.expires_at > now()`
    : [];
  if (!row) throw keyInvalid();
  // Refused now, and asked again the next time. A node that is behind does not know a new owner yet, so nothing is ended for good.
  if (row.wallet_kind === 'safe' && (await isRemoved(app, row.wallet, row.made_by))) throw keyInvalid();
  return {
    keyId: row.id,
    firmId: row.firm_id,
    onlyPrepare: row.scope === 'prepare',
    account: null,
    signedInBy: row.scope === 'session' ? row.made_by : null,
    madeBy: row.made_by,
    scope: row.scope,
    expiresAt: row.expires_at,
  };
}

/**
 * Asked once more inside the transaction that makes something lasting. A wallet that takes its desk back, or shuts a key, can do so after
 * `holderOf` has looked. It changes the firm first and then ends what is there, so whoever holds the firm's row is either before all of that,
 * and what they make is ended with the rest, or after it, and is refused here.
 */
export async function stillHolds(tx: Db, { firmId, keyId, account }: Holder): Promise<void> {
  await tx`SELECT 1 FROM firms WHERE id = ${firmId} FOR NO KEY UPDATE`;
  if (keyId === null) {
    const [desk] = await tx`SELECT 1 FROM room_desks WHERE firm_id = ${firmId} AND account_id = ${account}`;
    if (!desk) throw new Error('somebody acted for a desk that is not theirs');
    return;
  }
  const [key] = await tx`SELECT 1 FROM firm_keys WHERE id = ${keyId} AND revoked_at IS NULL AND expires_at > now() FOR SHARE`;
  if (!key) throw keyInvalid();
}

/** Only for somebody who has just signed in with the wallet. A key that was stolen must not be able to make itself last. */
export async function createKey(app: App, holder: KeyHolder, input: { scope: 'full' | 'prepare'; revokeOthers: boolean; days: number }) {
  const { firmId, signedInBy } = holder;
  if (signedInBy === null)
    throw new Refusal('payout_desk.key_needs_wallet', 'A key cannot make another key. Sign in with the wallet and make it there.');
  return transact(app.sql, async (tx) => {
    await stillHolds(tx, holder);
    if (input.revokeOthers)
      await tx`UPDATE firm_keys SET revoked_at = now() WHERE firm_id = ${firmId} AND scope <> 'session' AND revoked_at IS NULL`;
    const apiKey = newFirmKey();
    const rows = await tx<{ expires_at: Date }[]>`
      INSERT INTO firm_keys (id, firm_id, key_hash, ending, scope, made_by, expires_at)
      VALUES (${newId()}, ${firmId}, ${sha256(apiKey)}, ${apiKey.slice(-4)}, ${input.scope}, ${signedInBy}, now() + ${input.days} * interval '1 day') RETURNING expires_at`;
    return { apiKey, expiresAt: one(rows, 'key').expires_at.toISOString() };
  });
}

/** What only the wallet may do. A stolen key must not be able to shut the firm out, or keep it from hearing something. */
export function withWallet(holder: KeyHolder): KeyHolder {
  if (holder.signedInBy === null)
    throw new Refusal('payout_desk.key_needs_wallet', 'A key cannot do that. Sign in with the wallet and do it there.');
  return holder;
}

export async function listKeys(app: App, holder: KeyHolder): Promise<KeyInfo[]> {
  const rows = await app.sql<{ id: string; scope: KeyInfo['scope']; ending: string; created_at: Date; expires_at: Date }[]>`
    SELECT id, scope, ending, created_at, expires_at FROM firm_keys
    WHERE firm_id = ${withWallet(holder).firmId} AND revoked_at IS NULL AND expires_at > now() ORDER BY created_at DESC, id`;
  return rows.map((k) => ({
    id: k.id,
    scope: k.scope,
    ending: k.ending,
    createdAt: k.created_at.toISOString(),
    expiresAt: k.expires_at.toISOString(),
    own: k.id === holder.keyId,
  }));
}

/** One that is shut already stays shut, and that is no error. */
export async function shutKey(app: App, holder: KeyHolder, id: string): Promise<void> {
  if (id !== holder.keyId) withWallet(holder);
  const [found] = await app.sql`
    UPDATE firm_keys SET revoked_at = coalesce(revoked_at, now()) WHERE id = ${id} AND firm_id = ${holder.firmId} RETURNING id`;
  if (!found) throw new Refusal('payout_desk.key_not_found', 'There is no such key.');
}
