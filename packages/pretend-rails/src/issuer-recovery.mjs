// The issuer's own statement is its outbox. A stopped process can lose the
// HTTP reply, never the original payload or the issuer's final decision.
const WEEK = 7 * 86400000;
export function recovery({ db, now, run }) {
  db.exec(`CREATE TABLE IF NOT EXISTS recovery(id TEXT PRIMARY KEY, due INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS pending AFTER INSERT ON events BEGIN
 INSERT OR IGNORE INTO recovery VALUES(new.id,0); END;
 INSERT OR IGNORE INTO recovery SELECT id,0 FROM events WHERE delivered=0;
 CREATE TABLE IF NOT EXISTS expiries(id TEXT PRIMARY KEY,due INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS approved AFTER UPDATE OF result ON events
 WHEN json_extract(new.payload,'$.is')='ask' AND json_extract(new.result,'$.approved')=1
 BEGIN INSERT OR IGNORE INTO expiries VALUES(new.id,json_extract(new.payload,'$.at')+${WEEK}); END;
 INSERT OR IGNORE INTO expiries SELECT id,json_extract(payload,'$.at')+${WEEK} FROM events WHERE json_extract(payload,'$.is')='ask' AND json_extract(result,'$.approved')=1;
 UPDATE events SET delivered=1 WHERE advice IS NULL AND json_extract(result,'$.received')=1;`);
  // A shop may have collected before the deadline but lost the bank's
  // reply. Even a retry that's not due yet takes precedence over expiry.
  // Exclude those purchases before LIMIT so others can still finish.
  const expire = db.prepare(`SELECT e.id,e.payload FROM expiries x JOIN events e ON e.id=x.id
    WHERE x.due<=? AND NOT EXISTS (
      SELECT 1 FROM events c WHERE c.delivered=0 AND json_extract(c.payload,'$.is')='cleared'
        AND json_extract(c.payload,'$.ask')=e.id AND json_extract(c.payload,'$.card')=json_extract(e.payload,'$.card')
    ) ORDER BY x.due LIMIT 64`);
  const follow = db.prepare(
    "SELECT payload FROM events WHERE delivered=1 AND json_extract(payload,'$.ask')=? AND json_extract(result,'$.received')=1",
  );
  const remove = db.prepare('DELETE FROM expiries WHERE id=?');
  function close(row) {
    const ask = JSON.parse(row.payload);
    let held = BigInt(ask.minor);
    for (const step of follow.all(row.id)) {
      const event = JSON.parse(step.payload);
      if (event.card !== ask.card) continue;
      if (event.is === 'released' || event.is === 'cleared') held -= BigInt(event.minor);
      if (event.is === 'cleared' && event.last === true) held = 0n;
    }
    if (held > 0n) {
      const at = now();
      const id = 'expire:' + row.id;
      const body = JSON.stringify({
        id,
        is: 'released',
        ask: row.id,
        minor: ask.minor,
        currency: 'USD',
        card: ask.card,
        at,
        answerBy: Date.now(),
      });
      db.prepare('INSERT OR IGNORE INTO events(id,request,day,payload) VALUES(?,?,?,?)').run(
        id,
        body,
        new Date(at).toISOString().slice(0, 10),
        body,
      );
    }
    remove.run(row.id);
  }
  const ready = db.prepare(
    'SELECT r.id FROM recovery r JOIN events e ON e.id=r.id WHERE e.delivered=0 AND r.due<=? ORDER BY r.due,r.rowid LIMIT 16',
  );
  const later = db.prepare('UPDATE recovery SET due=? WHERE id=?');
  const sweep = (force = false) => {
    const pending = [];
    for (const row of expire.all(now())) close(row);
    db.exec('DELETE FROM recovery WHERE id IN (SELECT id FROM events WHERE delivered<>0)');
    for (const { id } of ready.all(force ? Number.MAX_SAFE_INTEGER : Date.now())) {
      later.run(Date.now() + 2000, id);
      // A rejection leaves this item due for the next attempt.
      pending.push(run(id).catch(() => later.run(Date.now() + 2000, id)));
    }
    return Promise.all(pending);
  };

  setInterval(sweep, 1000).unref();
  setImmediate(sweep);
  return sweep;
}
