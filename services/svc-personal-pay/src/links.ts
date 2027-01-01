import { hexOf, lowerHex, Refusal } from '@intafaced/feature-kit';
import { claimTypedData, depositTypedData, takeBackTypedData } from '@intafaced/personal-pay-vault';
import type { Link, Signed, ToSign } from '@intafaced/personal-pay-contract';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';
import type { Db } from './db.js';
import { awake, FROZEN, heldBack, linkAwake } from './freeze.js';
import { hashOf, idFrom, newCode, ownId } from './ids.js';
import { madeBefore, positive, room, wrongSignature } from './payments.js';
import { walletOf, type Who } from './people.js';
import { signedBy } from './network.js';
import { seenNow, withMoney } from './purse.js';
import { isHeld, isStill, linksWhere, linkTermsOf, type LinkRow, type LinkView } from './rows.js';
import { goesBack, linkOf, readBy } from './views.js';

const PUT_IN_SECONDS = 3_600n;
const notOpen = (why: string) => new Refusal('personal_pay.link_not_open', why);

async function byCode(app: App, code: string): Promise<LinkView> {
  const { sql } = app;
  const [row] = await linksWhere(sql, sql`l.code = ${code}`);
  if (!row) throw new Refusal('personal_pay.not_found', 'There is no link here.');
  return row;
}
async function own(app: App, who: Who, code: string): Promise<LinkView> {
  const row = await byCode(app, code);
  if (row.owner !== who.id) throw new Refusal('personal_pay.not_found', 'There is no link here.');
  return row;
}
const place = (app: App) => ({ chainId: app.network.at.chainId, vault: app.network.vault });
const putInWords = (app: App, l: LinkRow) =>
  depositTypedData(app.network.domain, app.network.vault, { terms: linkTermsOf(l), validBefore: l.put_in_before });

export async function createLink(
  app: App,
  who: Who,
  input: { id: string; claimKey: string; amount: string; note: string; openForDays: number; savingsFirst?: boolean | undefined },
): Promise<{ link: Link; toSign: ToSign[] }> {
  if (!app.links) throw new Refusal('personal_pay.links_unset', 'Links can’t be made here right now.');
  const me = await walletOf(app, who);
  const claimKey = lowerHex(input.claimKey);
  const [units, hash] = [positive(input.amount), hashOf(['link', claimKey, input.amount, input.note, input.openForDays])];
  const known = async (db: Db) => {
    const [row] = await db<LinkRow[]>`SELECT * FROM links WHERE given = ${input.id} AND owner = ${who.id}`;
    return madeBefore(row, hash);
  };
  if (!(await known(app.sql))) {
    const { time } = seenNow(app);
    await awake(app, who.id);
    await withMoney(app, { id: who.id, wallet: me.wallet }, async (tx, enough) => {
      if (await known(tx)) return;
      await room(tx, who.id);
      if (!input.savingsFirst) await enough(units);
      const expires = time + BigInt(input.openForDays) * 86_400n;
      const linkId = app.network.linkIdOf({ sender: me.wallet, claimKey, amount: units, expiresAt: expires });
      const [made] = await tx`
        INSERT INTO links (id, given, code, owner, owner_handle, from_wallet, claim_key, units, note, link_id, expires, put_in_before, request_hash)
        VALUES (${ownId(who.id, input.id)}, ${input.id}, ${newCode()}, ${who.id}, ${me.handle}, ${me.wallet}, ${claimKey}, ${units.toString()}, ${input.note}, ${linkId}, ${expires},
          ${time + PUT_IN_SECONDS}, ${hash}) ON CONFLICT DO NOTHING RETURNING id`;
      if (!made) throw new Refusal('personal_pay.claim_key_used', 'Each link needs a key of its own.');
    });
  }
  const { sql } = app;
  const [row] = await linksWhere(sql, sql`l.given = ${input.id} AND l.owner = ${who.id}`);
  if (!row) throw new Error('a link that was made is gone');
  const toSign = !row.is_signed && row.outcome === null && !isHeld(row) ? [{ id: row.given, typedData: putInWords(app, row) }] : [];
  return { link: await seen(app, who, row), toSign };
}

const seen = (app: App, who: Who, row: LinkView): Promise<Link> =>
  readBy(app, who.id, { row, again: () => byCode(app, row.code), see: (one, reader) => linkOf(app, one, reader) });
type Words = ToSign & { readonly typedData: Parameters<typeof signedBy>[1] };
/** The signature for exactly this. */
async function theOne(from: Address, { id, typedData }: Words, signatures: readonly Signed[]): Promise<Hex> {
  const given = signatures.find((s) => s.id === id);
  if (!given) throw new Refusal('personal_pay.signatures_missing', 'It isn’t signed yet. Nothing was sent.');
  const signature = hexOf(given.signature);
  if (!(await signedBy(from, typedData, signature))) throw wrongSignature();
  return signature;
}
const tooLate = () => new Refusal('personal_pay.over', 'It is too late for this link. Make a new one.');
/** The question that svc-money hasn't answered yet. */
const waitsAs = (l: LinkRow): bigint | null => (l.asked_signature === null ? null : l.take_no);
export async function signLink(app: App, who: Who, { code, signatures }: { code: string; signatures: readonly Signed[] }): Promise<Link> {
  const row = await own(app, who, code);
  const no = row.is_signed
    ? waitsAs(row)
    : await writeDown(app, who, { row, signatures }).catch(async (err: unknown) => {
        // The press before this one can have written it down in the meantime. Then it goes on, whatever this one met.
        if (!(err instanceof Refusal)) throw err;
        const [now] = await linksWhere(app.sql, app.sql`l.id = ${row.id}`);
        if (!now?.is_signed) throw err;
        return waitsAs(now);
      });
  if (no !== null) await app.promises?.take(no);
  return seen(app, who, await byCode(app, code));
}
async function writeDown(
  app: App,
  who: Who,
  { row, signatures }: { row: LinkView; signatures: readonly Signed[] },
): Promise<bigint | null> {
  // It has an hour to go in. Another link is as good, and that one is made with a yes of its own.
  if (isHeld(row)) throw heldBack();
  if (row.outcome !== null || row.put_in_before <= seenNow(app).time) throw tooLate();
  const signature = await theOne(row.from_wallet, { id: row.given, typedData: putInWords(app, row) }, signatures);
  await awake(app, who.id);
  const { promises } = app;
  return withMoney(app, { id: who.id, wallet: row.from_wallet }, async (tx, enough) => {
    const [now] = await tx<LinkRow[]>`SELECT * FROM links WHERE id = ${row.id}`;
    if (!isStill(now, row, (l) => [linkTermsOf(l), l.put_in_before])) throw tooLate();
    // The same words, a moment faster.
    if (now.is_signed) return waitsAs(now);
    if (isHeld(now)) throw heldBack();
    await enough(BigInt(row.units));
    const ours = promises === null ? null : await promises.next(tx);
    const [done] = await tx`
        UPDATE links SET ${ours === null ? tx`signature = ${signature}` : tx`asked_signature = ${signature}, take_no = ${ours}`}, signed_at = now(), said_no = NULL
        WHERE id = ${row.id} AND NOT is_signed AND outcome IS NULL RETURNING id`;
    if (!done) throw tooLate();
    return ours;
  });
}

export async function readLink(app: App, who: Who, code: string) {
  const row = await byCode(app, code);
  // A link that its sender hasn't filled yet is nobody else's business.
  if (row.signature === null && row.owner !== who.id) throw new Refusal('personal_pay.not_found', 'There is no link here.');
  const link = await seen(app, who, row);
  const { wallet } = await app.people.me(who);
  const claim = link.can.includes('collect') && wallet !== null ? claimTypedData(place(app), row.link_id, wallet) : null;
  return { link, claim };
}

/** Whoever is first with the link's key. The money can only go to the wallet that is signed in there, and whoever comes second is told so. */
export async function collect(app: App, who: Who, { code, signature }: { code: string; signature: string }): Promise<Link> {
  const row = await byCode(app, code);
  const me = await walletOf(app, who);
  if (row.owner === who.id) throw notOpen('This is your own link. You can take the money back.');
  const again = (row.collect_to === me.wallet || row.seen_to === me.wallet) && !goesBack(row, app.head?.time ?? 0n);
  if (!again) {
    if (row.outcome !== null || row.seen !== 'open' || row.back_signature !== null || row.expires <= seenNow(app).time)
      throw notOpen('This link can’t be collected any more.');
    const given = hexOf(signature);
    if (!(await signedBy(row.claim_key, claimTypedData(place(app), row.link_id, me.wallet), given))) throw wrongSignature();
    // Until it is collected it is its sender's, and theirs is what they froze.
    await linkAwake(app, row.owner);
    const [first] = await app.sql`
      UPDATE links SET collect_to = ${me.wallet}, collect_signature = ${given}, collect_at = now(), sent_at = NULL, sent_tx = NULL, before_tx = NULL
      WHERE id = ${row.id} AND collect_signature IS NULL AND back_signature IS NULL AND seen = 'open' AND outcome IS NULL RETURNING id`;
    // Their own first press, in another service of ours, is nobody else.
    if (!first && (await byCode(app, code)).collect_to !== me.wallet) throw notOpen('Somebody else was first with this link.');
  }
  return seen(app, who, await byCode(app, code));
}

/** Also while it is on its way in: whether it got there or not, it comes back and stays. */
const canGoBack = (row: LinkRow): void => {
  if (row.outcome !== null || (row.seen !== 'open' && row.seen !== null) || !row.is_signed || row.collect_signature !== null)
    throw notOpen('This money can’t be taken back: it is on its way already.');
};
/**
 * The first brings the money back out of the contract. The second takes away the number it went in with: the network can still take its newest blocks
 * back, and then nobody can put the money in again, whoever has the first signature.
 */
const wordsBack = (app: App, row: LinkRow): readonly [Words, Words] => [
  { id: row.given, typedData: takeBackTypedData(place(app), row.link_id) },
  { id: idFrom(row.id, 'cancel'), typedData: app.network.stopData({ from: row.from_wallet, nonce: row.link_id }) },
];
export async function backWords(app: App, who: Who, code: string): Promise<{ toSign: ToSign[] }> {
  const row = await own(app, who, code);
  canGoBack(row);
  return { toSign: [...wordsBack(app, row)] };
}
export async function takeBack(app: App, who: Who, { code, signatures }: { code: string; signatures: readonly Signed[] }): Promise<Link> {
  const row = await own(app, who, code);
  if (row.back_signature === null) {
    canGoBack(row);
    const [back, cancel] = await Promise.all(wordsBack(app, row).map((words) => theOne(row.from_wallet, words, signatures)));
    const [done] = await app.sql`
      UPDATE links SET back_signature = ${back ?? null}, cancel_signature = ${cancel ?? null}, sent_at = NULL, problem = nullif(problem, ${FROZEN})
      WHERE id = ${row.id} AND collect_signature IS NULL AND back_signature IS NULL AND outcome IS NULL RETURNING id`;
    if (!done && (await byCode(app, code)).back_signature === null) throw notOpen('Somebody collected it at this very moment.');
  }
  return seen(app, who, await byCode(app, code));
}
