import type { RoomDesk } from '@intafaced/payout-desk-contract';
import { getAddress, type Address } from 'viem';
import type { App } from '../app.js';
import { firmById, walletAllowed, type FirmRow, type Holder } from '../domain/firms.js';
import { clean } from '../domain/list.js';
import { Refusal } from '../errors.js';
import { newCode, newId } from '../ids.js';
import { one, transact, type Db } from '../store/db.js';
import { nameOf, type Me } from './people.js';

/**
 * WHOSE DESK IT IS. An account has one desk, paid from the wallet the app gave it. The second person is a name that the owner typed, until somebody who is
 * signed in under that name opens the link. Nothing here looks anybody up for somebody else, so no answer can say whether a person or a desk exists.
 */

interface ApproverRow {
  firm_id: string;
  handle: string;
  code: string;
  account_id: string | null;
  wallet: Address | null;
}
const approverOf = async (db: Db, firmId: string): Promise<ApproverRow | null> =>
  (await db<ApproverRow[]>`SELECT * FROM room_approvers WHERE firm_id = ${firmId}`)[0] ?? null;

/** Their own desk. Null: they have none. */
export async function deskOf(db: Db, account: string): Promise<(Holder & { readonly account: string }) | null> {
  const [desk] = await db<{ firm_id: string }[]>`SELECT firm_id FROM room_desks WHERE account_id = ${account}`;
  return desk === undefined ? null : { firmId: desk.firm_id, keyId: null, onlyPrepare: false, account };
}
export async function ownDesk(db: Db, account: string): Promise<Holder & { readonly account: string }> {
  const desk = await deskOf(db, account);
  if (desk === null) throw new Refusal('payout_desk.no_desk', 'You have no payout desk yet. Open one first.');
  return desk;
}

export async function deskView(db: Db, firmId: string): Promise<RoomDesk> {
  const [firm, second] = await Promise.all([firmById(db, firmId), approverOf(db, firmId)]);
  return {
    name: firm.name,
    wallet: getAddress(firm.wallet),
    approver: second && { handle: second.handle, joined: second.account_id !== null, code: second.code },
  };
}

const notThemselves = () => new Refusal('payout_desk.second_approver_not_allowed', 'The second person has to be somebody else.');

/** The same desk again when they have one: it goes by the account, so a second press, tab or device opens no second one. */
export async function openDesk(
  app: App,
  me: Me & { readonly wallet: Address },
  input: { readonly name: string; readonly approver: string | null },
): Promise<RoomDesk> {
  const second = input.approver === null ? null : nameOf(input.approver);
  if (second === me.handle) throw notThemselves();
  const firmId = await transact(app.sql, async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`room-desk:${me.id}`}, 0))`;
    const known = await deskOf(tx, me.id);
    if (known !== null) return known.firmId;
    const no = () => new Refusal('payout_desk.wallet_not_allowed', 'A desk can’t be opened with this wallet.');
    if (!walletAllowed(app, me.wallet)) throw no();
    // `signs_itself`: whose a signature is, is computed here and no node has a say in it.
    const [made] = await tx<{ id: string }[]>`
      INSERT INTO firms (id, wallet, wallet_kind, signs_itself, name, account_id)
      VALUES (${newId()}, ${me.wallet}, 'key', true, ${clean(input.name) || 'No name'}, ${me.id}) ON CONFLICT (wallet) DO NOTHING RETURNING id`;
    if (!made) throw no();
    await tx`INSERT INTO room_desks (account_id, firm_id, handle) VALUES (${me.id}, ${made.id}, ${me.handle})`;
    if (second !== null) await tx`INSERT INTO room_approvers (firm_id, handle, code) VALUES (${made.id}, ${second}, ${newCode()})`;
    return made.id;
  });
  return deskView(app.sql, firmId);
}

/** Somebody else as the second person, or nobody, while the one before has not joined. Each name gets a link of its own, and the last one ends. */
export async function nameApprover(app: App, me: Me, approver: string | null): Promise<RoomDesk> {
  const second = approver === null ? null : nameOf(approver);
  if (second === me.handle) throw notThemselves();
  const { firmId } = await ownDesk(app.sql, me.id);
  await transact(app.sql, async (tx) => {
    await lockFirm(tx, firmId);
    const now = await approverOf(tx, firmId);
    if (now !== null && now.account_id !== null) {
      if (now.handle === second) return;
      throw new Refusal('payout_desk.approver_joined', `@${now.handle} approves your payouts already and can’t be replaced here.`);
    }
    if (now?.handle === second) return;
    await tx`DELETE FROM room_approvers WHERE firm_id = ${firmId}`;
    if (second !== null) await tx`INSERT INTO room_approvers (firm_id, handle, code) VALUES (${firmId}, ${second}, ${newCode()})`;
  });
  return deskView(app.sql, firmId);
}
const lockFirm = async (tx: Db, firmId: string): Promise<FirmRow> =>
  one(await tx<FirmRow[]>`SELECT * FROM firms WHERE id = ${firmId} FOR NO KEY UPDATE`, 'firm');

/** One answer for a wrong code, for somebody else's, and for one that has ended. */
const nowhere = () =>
  new Refusal('payout_desk.link_not_found', 'There is nothing behind this link for the account you are signed in with.');
async function invited(db: Db, me: Me, code: string): Promise<ApproverRow> {
  const [row] = await db<ApproverRow[]>`SELECT * FROM room_approvers WHERE code = ${code}`;
  // Once somebody has joined, the account counts: a name can go to somebody else later.
  if (!row || (row.account_id === null ? row.handle !== me.handle : row.account_id !== me.id)) throw nowhere();
  return row;
}
async function joining(db: Db, row: ApproverRow) {
  const [firm, [desk]] = await Promise.all([
    firmById(db, row.firm_id),
    db<{ handle: string }[]>`SELECT handle FROM room_desks WHERE firm_id = ${row.firm_id}`,
  ]);
  return { firm: firm.name, by: desk?.handle ?? '', joined: row.account_id !== null };
}
export const readInvitation = async (app: App, me: Me, code: string) => joining(app.sql, await invited(app.sql, me, code));

export async function join(app: App, me: Me & { readonly wallet: Address }, code: string) {
  return transact(app.sql, async (tx) => {
    const { firm_id: firmId } = await invited(tx, me, code);
    const firm = await lockFirm(tx, firmId);
    // Again under the lock: the owner may have named somebody else meanwhile, and then this link has ended.
    const row = await invited(tx, me, code);
    if (row.account_id !== null) return joining(tx, row);
    if (me.wallet === firm.wallet || !walletAllowed(app, me.wallet)) throw nowhere();
    await tx`UPDATE room_approvers SET account_id = ${me.id}, wallet = ${me.wallet}, joined_at = now() WHERE firm_id = ${firmId}`;
    await tx`UPDATE firms SET second_approver = ${me.wallet} WHERE id = ${firmId}`;
    return { ...(await joining(tx, row)), joined: true };
  });
}

/** The second person was named, and nobody has opened the link yet. Until then no list is fixed: it would be for one signature alone. */
export async function approverIsThere(db: Db, firmId: string): Promise<void> {
  const second = await approverOf(db, firmId);
  if (second !== null && second.account_id === null)
    throw new Refusal(
      'payout_desk.approver_waits',
      `Send @${second.handle} their link first. They have to open it before they can approve.`,
    );
}

/** The accounts whose yes a payout of this desk needs: whoever pays, and whoever signs as the second person. */
export async function accountsOf(db: Db, firmId: string): Promise<{ readonly owner: string; readonly second: string | null }> {
  const rows = await db<{ owner: string; second: string | null }[]>`
    SELECT d.account_id AS owner, a.account_id AS second FROM room_desks d LEFT JOIN room_approvers a ON a.firm_id = d.firm_id WHERE d.firm_id = ${firmId}`;
  return one(rows, 'desk');
}
