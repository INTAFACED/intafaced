import { messageOf } from '@intafaced/feature-kit';
import type { RoomPayout, TypedData } from '@intafaced/payout-desk-contract';
import {
  createPublicClient,
  createTestClient,
  encodeFunctionData,
  getAddress,
  http,
  parseAbi,
  parseEther,
  publicActions,
  walletActions,
} from 'viem';
import type { Address, Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { Log } from '../app.js';
import { digestOf, ownSignature } from '../chain/chain.js';
import { readCursor } from '../chain/cursor.js';
import { NOBODY } from '../chain/desk.js';
import { CHAIN, type Dollar } from '../chain/network.js';
import { notFound } from '../domain/payouts.js';
import { Refusal } from '../errors.js';
import { wire } from '../money.js';
import { iso, transact, type Db, type Sql } from '../store/db.js';

/**
 * THE DOLLARS OF A PAYOUT THAT WAS CANCELLED. Its owner had signed it, so no list of ours can say that nothing of it comes any more: only the token can. So
 * their wallet signs one more thing, which the token knows by itself: this number is taken, for nothing. Once it is, svc-money reads that at the token and
 * keeps the dollars no longer. Until then they stay promised, and at the latest until what was signed ends.
 *
 * What is signed here can pay nobody and move nothing, whoever hands it in.
 */
const ABI = parseAbi([
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
  'function cancelAuthorization(address authorizer, bytes32 nonce, bytes signature)',
]);
const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
const CANCEL = [
  { name: 'authorizer', type: 'address' },
  { name: 'nonce', type: 'bytes32' },
];
const AT_ONCE = 50;
/** One that the network didn't take is sent again after so long. */
const AGAIN_S = 10;

const stopData = ({ domain }: Dollar, wallet: Address, nonce: Hex): TypedData => ({
  domain: { ...domain, verifyingContract: getAddress(domain.verifyingContract) },
  types: { EIP712Domain: DOMAIN, CancelAuthorization: CANCEL },
  primaryType: 'CancelAuthorization',
  message: { authorizer: getAddress(wallet), nonce },
});

interface Held {
  version: number;
  total: string;
  ends: bigint;
  nonce: Hex;
  second: Address | null;
  list: Hex;
  wallet: Address;
  payout: Hex;
  stopping: boolean;
}
/**
 * Versions whose owner's signature came here, that don't go on, and that the network could still take. Once the token shows their number as taken, their
 * dollars are free in the wallet. One that was paid all the same stands here until its state says so. What may leave in a day counts them until no other block can take the place of that one, so until then they stand here.
 */
async function heldOf(db: Db, payoutId: string): Promise<Held[]> {
  const final = (await readCursor(db))?.final.time ?? 0n;
  return [
    ...(await db<Held[]>`
      SELECT v.version, v.total, v.valid_before AS ends, v.authorization_nonce AS nonce, v.second_approver AS second, v.list_hash AS list, f.wallet,
        p.chain_payout_id AS payout, s.version IS NOT NULL AS stopping
      FROM payout_versions v JOIN payouts p ON p.id = v.payout_id JOIN firms f ON f.id = p.firm_id
      LEFT JOIN landings g ON g.payout_id = p.id LEFT JOIN room_stops s ON s.payout_id = v.payout_id AND s.version = v.version
      WHERE p.id = ${payoutId} AND v.valid_before > ${final} AND (p.withdrawn_at IS NOT NULL OR v.version < p.version)
       
        AND (v.version IS DISTINCT FROM g.version OR p.state NOT IN ('seen', 'paid')) AND NOT coalesce(s.over, false)
        AND EXISTS (SELECT 1 FROM room_promises r WHERE r.payout_id = v.payout_id AND r.version = v.version AND (r.said IS NULL OR r.said = 'yes'))
      ORDER BY v.version`),
  ];
}
/** What of a payout is still kept although it doesn't go on. For its owner alone. */
export const keptFor = async (db: Db, dollar: Dollar, payoutId: string): Promise<RoomPayout['held']> =>
  (await heldOf(db, payoutId)).map(({ version, total, ends, nonce, second, list, wallet, payout, stopping }) => ({
    version,
    amount: wire(total),
    until: iso(ends),
    stopping,
    toStop: stopping ? null : stopData(dollar, wallet, nonce),
    terms: { payout, second: second ?? NOBODY, ends: ends.toString(), list },
  }));

/** Keeps what their wallet signed. It goes to the network from here on, however often that takes. The same one again is the same. */
export async function stop(
  sql: Sql,
  dollar: Dollar,
  { payoutId, version, signature }: { payoutId: string; version: number; signature: Hex },
): Promise<void> {
  await transact(sql, async (tx) => {
    const [row] = await tx`SELECT 1 FROM payouts WHERE id = ${payoutId} FOR UPDATE`;
    if (!row) throw notFound();
    const [known] = await tx`SELECT 1 FROM room_stops WHERE payout_id = ${payoutId} AND version = ${version}`;
    if (known) return;
    const held = (await heldOf(tx, payoutId)).find((one) => one.version === version);
    if (!held) throw new Refusal('payout_desk.not_possible_now', 'No dollars are kept for a cancelled payout here.');
    const good = await ownSignature(held.wallet, digestOf(stopData(dollar, held.wallet, held.nonce)), signature);
    if (good === null)
      throw new Refusal('payout_desk.signature_invalid', 'This signature is not from the wallet that pays. Nothing was changed.');
    await tx`INSERT INTO room_stops (payout_id, version, signature) VALUES (${payoutId}, ${version}, ${good})`;
  });
}

interface Open {
  payout_id: string;
  version: number;
  signature: Hex;
  seen: boolean;
  wallet: Address;
  nonce: Hex;
  ends: bigint;
  rested: boolean;
}
/** Hands in what was signed, looks whether the token has it, and goes on until no other block can take its place. */
export class Stops {
  private readonly client;
  /** Sends nothing else, and is gone with the process: the numbers of the one that sends payouts are counted, and nothing else may use one. */
  private readonly account = privateKeyToAccount(generatePrivateKey());
  private ready = false;
  constructor(private readonly parts: { readonly sql: Sql; readonly node: string; readonly dollar: Dollar; readonly log: Log }) {
    this.client = createPublicClient({ chain: CHAIN, transport: http(parts.node, { timeout: 10_000 }), cacheTime: 0 });
  }

  async round(): Promise<void> {
    const { sql } = this.parts;
    const open = await sql<Open[]>`
      SELECT s.payout_id, s.version, s.signature, s.seen, f.wallet, v.authorization_nonce AS nonce, v.valid_before AS ends,
        s.tried_at IS NULL OR s.tried_at < now() - make_interval(secs => ${AGAIN_S}) AS rested
      FROM room_stops s JOIN payout_versions v ON v.payout_id = s.payout_id AND v.version = s.version
      JOIN payouts p ON p.id = s.payout_id JOIN firms f ON f.id = p.firm_id
      WHERE NOT s.over ORDER BY s.seen, s.tried_at NULLS FIRST, s.asked_at LIMIT ${AT_ONCE}`;
    if (open.length === 0) return;
    const final = await this.client.getBlock({ blockTag: 'finalized' });
    for (const one of open) {
      const isOver = final.timestamp >= one.ends || (await this.taken(one, final.number));
      const seen = isOver || (await this.taken(one));
      if (isOver || seen !== one.seen)
        await sql`UPDATE room_stops SET seen = ${seen}, over = ${isOver} WHERE payout_id = ${one.payout_id} AND version = ${one.version}`;
      if (!seen && one.rested) await this.send(one);
    }
  }
  private taken = ({ wallet, nonce }: Open, blockNumber?: bigint): Promise<boolean> =>
    this.client.readContract({
      address: this.parts.dollar.address,
      abi: ABI,
      functionName: 'authorizationState',
      args: [wallet, nonce],
      ...(blockNumber === undefined ? {} : { blockNumber }),
    });
  /** What became of it is read in the next round. Twice is harmless: the token takes a number once. */
  private async send({ payout_id, version, wallet, nonce, signature }: Open): Promise<void> {
    const { sql, node, dollar, log } = this.parts;
    await sql`UPDATE room_stops SET tried_at = now() WHERE payout_id = ${payout_id} AND version = ${version}`;
    const client = createTestClient({ mode: 'anvil', chain: CHAIN, transport: http(node, { timeout: 10_000 }) })
      .extend(publicActions)
      .extend(walletActions);
    try {
      // `makeReady` has made sure that this is a practice network, where the fees cost nobody anything.
      if (!this.ready) await client.setBalance({ address: this.account.address, value: parseEther('100') });
      this.ready = true;
      const data = encodeFunctionData({ abi: ABI, functionName: 'cancelAuthorization', args: [wallet, nonce, signature] });
      await client.sendTransaction({ account: this.account, to: dollar.address, data });
    } catch (err) {
      this.ready = false;
      log.warn(
        { payout: payout_id, err: messageOf(err).slice(0, 300) },
        'a cancelled payout could not be handed in; the next round tries again',
      );
    }
  }
}
