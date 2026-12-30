import type { LinkedWallets, TypedData } from '@intafaced/onchain-desk-contract';
import { getAddress, isAddress, recoverTypedDataAddress, size, type Address, type Hex } from 'viem';
import type { App } from '../app.js';
import { lower } from '../chain/chain.js';
import { CHAIN } from '../chain/network.js';
import { Refusal } from '../errors.js';

/** A proof is worth so long. Our clock and the person's may differ by a minute. */
const PROOF_SECONDS = 600;
const CLOCKS_DIFFER = 60;
const PROVES = 'I use this wallet in my INTAFACED account. This moves no money and allows nothing.';

const nowSeconds = () => Math.floor(Date.now() / 1000);

export function walletIn(text: string): Address {
  if (!isAddress(text, { strict: false })) throw new Refusal('onchain_desk.wallet_invalid', 'That is not a wallet address.');
  return lower(text);
}

const TYPES = {
  WalletProof: [
    { name: 'statement', type: 'string' },
    { name: 'wallet', type: 'address' },
    { name: 'account', type: 'string' },
    { name: 'at', type: 'uint256' },
  ],
} as const;
const domain = { name: 'INTAFACED', version: '1', chainId: CHAIN.id } as const;

export function startProof(person: string, text: string): { typedData: TypedData; at: number } {
  const at = nowSeconds();
  const message = { statement: PROVES, wallet: getAddress(walletIn(text)), account: person, at: String(at) };
  const types = { WalletProof: TYPES.WalletProof.map((field) => ({ ...field })) };
  return { typedData: { domain, types, primaryType: 'WalletProof', message }, at };
}

/** Whoever holds the key owns the wallet, so the newest proof counts. An older one, kept by somebody, never takes the wallet back. */
export async function prove(
  app: App,
  { person, text, input }: { person: string; text: string; input: { at: number; signature: Hex } },
): Promise<LinkedWallets> {
  const wallet = walletIn(text);
  const age = nowSeconds() - input.at;
  if (age > PROOF_SECONDS || age < -CLOCKS_DIFFER)
    throw new Refusal('onchain_desk.proof_expired', 'This proof is too old. Ask for a new one and sign that.');
  const message = { statement: PROVES, wallet: getAddress(wallet), account: person, at: BigInt(input.at) };
  const signer =
    size(input.signature) === 65
      ? await recoverTypedDataAddress({ domain, types: TYPES, primaryType: 'WalletProof', message, signature: input.signature }).catch(
          () => null,
        )
      : null;
  if (signer === null || lower(signer) !== wallet)
    throw new Refusal('onchain_desk.signature_invalid', 'The signature is not from this wallet, or not for this account.');
  const taken = await app.sql`
    INSERT INTO wallet_owners (wallet, person, signed_at) VALUES (${wallet}, ${person}, ${input.at})
    ON CONFLICT (wallet) DO UPDATE SET person = excluded.person, signed_at = excluded.signed_at, proven_at = now()
      WHERE excluded.signed_at > wallet_owners.signed_at OR (excluded.signed_at = wallet_owners.signed_at AND excluded.person = wallet_owners.person)
    RETURNING wallet`;
  if (taken.length === 0)
    throw new Refusal('onchain_desk.proof_expired', 'A newer proof for this wallet exists. Ask for a new one and sign that.');
  return linkedOf(app, person);
}

export async function linkedOf(app: App, person: string): Promise<LinkedWallets> {
  const rows = await app.sql<{ wallet: Address; proven_at: Date }[]>`
    SELECT wallet, proven_at FROM wallet_owners WHERE person = ${person} ORDER BY proven_at DESC, wallet`;
  return { wallets: rows.map((r) => ({ wallet: getAddress(r.wallet), provenAt: r.proven_at.toISOString() })) };
}

/** Every call about a wallet goes through here. The answer is the same whether somebody else has it or nobody. */
export async function ownWallet(app: App, person: string, text: string): Promise<Address> {
  const wallet = walletIn(text);
  const [row] = await app.sql`SELECT 1 FROM wallet_owners WHERE wallet = ${wallet} AND person = ${person}`;
  if (row === undefined)
    throw new Refusal('onchain_desk.wallet_not_yours', 'Show first that this wallet is yours: sign the proof with it.');
  return wallet;
}

/** An order of somebody else is not there. */
export async function ownOrder(app: App, person: string, uid: string): Promise<string> {
  const [row] = await app.sql`
    SELECT 1 FROM signed_orders o JOIN wallet_owners w ON w.wallet = o.wallet WHERE o.uid = ${lower(uid)} AND w.person = ${person}`;
  if (row === undefined) throw new Refusal('onchain_desk.order_not_found', 'There is no such order here.');
  return uid;
}
