/** Practice shops whose sales come back by themselves, so that anybody can try on a practice stack what becomes of a sale that is reversed after it was paid.
 * Whoever sells with this pretend bank calls their own shop by one of these names. Each bill they write under it is paid as always, they can give a part of it
 * back, and `BACK_AFTER_MS` after it was paid the partner takes the sale back. Then it brings what the shop hadn't given back by then.
 *
 * It follows from the name on the bill and from the time, and nobody can ask for it: a bill under any other name stays paid, also one of the same shop.
 * Only the two pretend partners read this (`bank-book.mjs`, `straight.mjs`). A connection to a real one never does. */
import { rupiahBook } from './rupiah.mjs';

/** Paid from Spending, or from a wallet through our contract. */
export const COMES_BACK = 'Warung Kembali';
/** Paid from a wallet straight to the partner. */
export const COMES_BACK_STRAIGHT = 'Langsung Kembali';
/** Long enough to give a part back first. */
export const BACK_AFTER_MS = 5 * 60_000;

/** The rupiah of a payment that had arrived lie at the partner again. What the shop has given back of it already doesn't come a second time. False: nothing
 * was left of it, so it stays as it is. */
export function takeBack(db, ref, now) {
  const { terms } = db.prepare('SELECT terms FROM orders WHERE ref=?').get(ref);
  const gone = db
    .prepare('SELECT CAST(coalesce(sum(minor),0) AS TEXT) AS minor FROM refunds WHERE paid=? AND at IS NOT NULL')
    .get(ref).minor;
  const left = BigInt(JSON.parse(terms).minor) - BigInt(gone);
  if (left <= 0n) return false;
  db.prepare("INSERT INTO journal(ref,at,state) VALUES(?,?,'returned')").run(ref, now);
  rupiahBook(db, () => now).back(ref, left, 'returned');
  return true;
}

/** Of the partner in `bank.mjs`: takes back whatever has come so far. `ref`: only this payment. */
export function comesBack(db, clock) {
  const due =
    db.prepare(`SELECT o.ref FROM orders o JOIN till_bills b ON b.code=json_extract(o.terms,'$.code') JOIN journal j ON j.ref=o.ref AND j.state='arrived'
   WHERE b.name=? AND j.at<=? AND (?3 IS NULL OR o.ref=?3) AND NOT EXISTS(SELECT 1 FROM journal r WHERE r.ref=o.ref AND r.state='returned') ORDER BY o.ref`);
  return (ref = null) => {
    const now = clock();
    for (const one of due.all(COMES_BACK, now - BACK_AFTER_MS, ref)) takeBack(db, one.ref, now);
  };
}
