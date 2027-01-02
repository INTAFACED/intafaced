/** Payments whose dollars wait in our contract for this pretend partner: its word that it has paid, or hasn't, and its part of a refund, signed with a wallet
 * of its own. It believes nobody: a word follows from its own book, and a refund from rupiah that a shop gave back. */
const hex = (text, bytes) => typeof text === 'string' && new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`).test(text);
const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];
/** As `packages/personal-pay-vault/contracts/PayOnce.sol` reads it. */
export const wordFor = ({ id, contract, chain }, made) => {
  const primaryType = made ? 'Paid' : 'NotPaid';
  return {
    domain: { name: 'Pay once', version: '1', chainId: Number(chain), verifyingContract: contract },
    types: { EIP712Domain: DOMAIN, [primaryType]: [{ name: 'payment', type: 'bytes32' }] },
    primaryType,
    message: { payment: id },
  };
};

export function wordBook(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS payments(ref TEXT PRIMARY KEY,id TEXT NOT NULL UNIQUE,contract TEXT NOT NULL,chain INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS dollars(ref TEXT PRIMARY KEY,paid TEXT NOT NULL,units INTEGER NOT NULL,until INTEGER NOT NULL);`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('dollars') WHERE name='number'").get())
    db.exec('ALTER TABLE dollars ADD COLUMN number TEXT');
  const read = db.prepare('SELECT id,contract,chain FROM payments WHERE ref=?');
  const sum = db.prepare('SELECT CAST(coalesce(sum(units),0) AS TEXT) AS units FROM dollars WHERE paid=? AND ref<>?');
  return {
    of: (ref) => read.get(ref),
    /** One number of ours belongs to one payment there, for good. False: it says something else than before. */
    note(ref, payment) {
      if (payment === undefined) return read.get(ref) === undefined;
      if (!hex(payment?.id, 32) || !hex(payment.contract, 20) || !Number.isSafeInteger(payment.chain)) return false;
      db.prepare('INSERT OR IGNORE INTO payments VALUES(?,?,?,?)').run(ref, payment.id, payment.contract, payment.chain);
      const is = read.get(ref);
      return is?.id === payment.id && is.contract === payment.contract && is.chain === payment.chain;
    },
    /** What it signs so that dollars it got go back. Never more than it got, and for each refund one number: another one only once the time of the one before
     * has run out. A real partner then looks at the contract first, and signs nothing more if the one before has landed. */
    back({ ref, of, toSign }, { from, got, now }) {
      const payment = read.get(of);
      const m = toSign?.message;
      if (!payment || toSign.primaryType !== 'ReceiveWithAuthorization' || Number(toSign.domain?.chainId) !== payment.chain) return null;
      if (String(m?.from).toLowerCase() !== from.toLowerCase() || String(m.to).toLowerCase() !== payment.contract.toLowerCase())
        return null;
      const [units, until] = [m.value, m.validBefore].map((n) => (/^\d{1,18}$/.test(String(n)) ? BigInt(n) : null));
      const number = hex(m.nonce, 32) ? m.nonce.toLowerCase() : null;
      if (!units || !until || !number || BigInt(sum.get(of, ref).units) + units > got) return null;
      const was = db.prepare('SELECT paid,units,until,number FROM dollars WHERE ref=?').get(ref);
      const isSame = was && BigInt(was.units) === units && BigInt(was.until) === until && was.number === number;
      // Its share is rounded by what came back before this refund, so once its time ran out it can be one unit more or less.
      const isNext = was && now >= was.until && [-1n, 0n, 1n].includes(units - BigInt(was.units));
      if (was && (was.paid !== of || !(isSame || isNext))) return null;
      db.prepare(
        `INSERT INTO dollars(ref,paid,units,until,number) VALUES(?,?,?,?,?)
         ON CONFLICT(ref) DO UPDATE SET units=excluded.units,until=excluded.until,number=excluded.number`,
      ).run(ref, of, units, until, number);
      return { ref, sign: toSign };
    },
  };
}
