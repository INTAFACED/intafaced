/** What a shop gives back at this pretend partner. A refund has one number for good: asked again under it, the answer is the same and no second
 * rupiah leaves the shop. All refunds of one payment together are never more than the shop got. */
export function refundBook(db, clock) {
  db.exec(`CREATE TABLE IF NOT EXISTS refunds(ref TEXT PRIMARY KEY,paid TEXT NOT NULL,owner TEXT NOT NULL,minor INTEGER NOT NULL,at INTEGER,UNIQUE(ref,paid));
 CREATE INDEX IF NOT EXISTS refunds_of ON refunds(paid);`);
  const read = db.prepare('SELECT paid,owner,CAST(minor AS TEXT) AS minor,at FROM refunds WHERE ref=?');
  const sum = db.prepare('SELECT CAST(coalesce(sum(minor),0) AS TEXT) AS minor FROM refunds WHERE paid=? AND at IS NOT NULL');
  const told = (ref) => {
    const row = read.get(ref);
    if (!row) return { ref, state: 'missing' };
    return { ref, of: row.paid, minor: row.minor, ...(row.at === null ? { state: 'refused' } : { state: 'done', atMs: String(row.at) }) };
  };
  return {
    told,
    /** `got`: whole rupiah that the shop of this owner received for that payment. Null: it never did. */
    give({ ref, of, owner, minor }, got) {
      const was = read.get(ref);
      if (was) return was.paid === of && was.owner === owner && was.minor === minor ? told(ref) : { ref, state: 'conflict' };
      const fits = got !== null && BigInt(sum.get(of).minor) + BigInt(minor) <= BigInt(got);
      db.prepare('INSERT INTO refunds VALUES(?,?,?,?,?)').run(ref, of, owner, BigInt(minor), fits ? clock() : null);
      return told(ref);
    },
  };
}
