/** A test sample travels only to a simulated collection point. The maker receives
 * no address, card number, account or spending details. One sample per card. */
const steps = ['none', 'ordered', 'sent', 'delivered', 'activated'];
const actions = ['read', 'order', 'send', 'receive', 'activate'];
export function maker(db, setting, now) {
  if (setting !== 'stand-in') return () => null;
  db.exec('CREATE TABLE IF NOT EXISTS samples(card TEXT NOT NULL, step INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(card,step))');
  const last = db.prepare('SELECT step,at FROM samples WHERE card=? ORDER BY step DESC LIMIT 1');
  const store = db.prepare('INSERT INTO samples(card,step,at) VALUES(?,?,?)');
  return (event) => {
    const { card, action } = event;
    const next = actions.indexOf(action);
    if (
      typeof card !== 'string' ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(card) ||
      next < 0 ||
      Object.keys(event).some((k) => !['card', 'is', 'action'].includes(k))
    )
      return null;
    const current = last.get(card)?.step ?? 0;
    if (next > current + 1) return null;
    if (next === current + 1) store.run(card, next, now());
    const row = last.get(card);
    return { card, state: steps[row?.step ?? 0], at: row ? String(row.at) : null, simulated: true };
  };
}
