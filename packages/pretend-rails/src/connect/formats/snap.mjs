/** A partner that speaks SNAP, the interface for payments that Indonesia's central bank prescribes. Our balance with it is kept in rupiah.
 *
 * Read in the public descriptions of firms that speak it: the calls for a QRIS code (47 makes one, 48 reads one, 50 pays, 51 asks, and the refund), how
 * the token and every call are signed, and the codes of its answers. Not read anywhere, so a guess until a partner shows its own: the shape of its list
 * (`history`), and how it signs its own calls. The central bank's specification itself couldn't be opened.
 *
 * - `X-EXTERNAL-ID` is good for one day only, and the next day the same number could be paid again. `core.mjs` sends a payment once and then only asks.
 * - 5xx and 504 or no answer: nobody knows. 202 and 409: it has this number, so it is asked for.
 * - It says nothing about dollars. `rate()` is what whoever changes them gives. */
import { createHash, createHmac, createSign, createVerify } from 'node:crypto';
import { Unknown, line, unitsOf } from '../line.mjs';

const STATES = new Map([
  ['00', 'paid'],
  ['04', 'back'],
  ['05', 'failed'],
  ['06', 'failed'],
  ['07', 'missing'],
]);
const EARLY_MS = 60_000;
const DAY = 86_400_000;
const PATHS = {
  token: '/v1.0/access-token/b2b',
  make: '/v1.0/qr/qr-mpm-generate',
  read: '/v1.0/qr/qr-mpm-decode',
  pay: '/v1.0/qr/qr-mpm-payment',
  ask: '/v1.0/qr/qr-mpm-query',
  refund: '/v1.0/qr/qr-mpm-refund',
  close: '/v1.0/qr/qr-expire',
  balance: '/v1.0/balance-inquiry',
  history: '/v1.0/transaction-history-list',
};
/** As SNAP writes a time: in Jakarta, to the second. */
export const stamp = (at) => `${new Date(at + 7 * 3_600_000).toISOString().slice(0, 19)}+07:00`;
export const hash = (raw) => createHash('sha256').update(raw).digest('hex');
const idr = (minor) => ({ value: `${minor}.00`, currency: 'IDR' });
const rupiah = ({ value, currency }) => {
  if (currency !== 'IDR') throw new Unknown('another currency');
  // Hundredths of a rupiah don't exist, so an amount with some can't be read.
  return unitsOf(value, 0);
};

/**
 * @param {{ origin: string, clock: () => number, rate: () => Promise<bigint>,
 *   keys: { client: string, secret: string, privateKey: string, channel: string, account: string, theirPublicKey: string },
 *   terms: { doubtMs: number, lateMs?: number, margin?: string, shopOf?: (owner: string) => { number: string, merchant: string } | null } }} with_
 */
export function format({ origin, clock, rate, keys, terms }) {
  const ask = line({ origin });
  let pass = null;
  let n = 0;
  /** Digits only: not every firm takes letters. Never the same twice in a day, also after a restart. */
  const fresh = () => `1${clock()}${String((n = (n + 1) % 10_000)).padStart(4, '0')}`;
  async function token() {
    if (pass && clock() < pass.until) return pass.token;
    const at = stamp(clock());
    const signature = createSign('RSA-SHA256').update(`${keys.client}|${at}`).sign(keys.privateKey, 'base64');
    const headers = { 'x-timestamp': at, 'x-client-key': keys.client, 'x-signature': signature };
    const { status, said } = await ask({ method: 'POST', path: PATHS.token, headers, raw: '{"grantType":"client_credentials"}' });
    if (status !== 200) throw new Unknown(`no token: ${said.responseCode}`);
    pass = { token: said.accessToken, until: clock() + Number(said.expiresIn) * 1000 - EARLY_MS };
    return pass.token;
  }
  async function call(what, body, number = fresh()) {
    const [bearer, at, raw, path] = [await token(), stamp(clock()), JSON.stringify(body), PATHS[what]];
    const signature = createHmac('sha512', keys.secret)
      .update(['POST', path, bearer, hash(raw), at].join(':'))
      .digest('base64');
    const headers = {
      authorization: `Bearer ${bearer}`,
      'x-timestamp': at,
      'x-signature': signature,
      'x-partner-id': keys.client,
      'x-external-id': number,
      'channel-id': keys.channel,
    };
    const { status, said } = await ask({ method: 'POST', path, headers, raw });
    return { status, said };
  }
  const must = ({ status, said }) => {
    if (status !== 200) throw new Unknown(`refused with ${said.responseCode}`);
    return said;
  };
  /** One for each payment and refund, and the same whenever it is made out again. */
  const numberOf = (kind, { day, n: one }) => `${kind}${day.replaceAll('-', '')}${String(one).padStart(9, '0')}`;
  async function look({ ref, at }) {
    const { status, said } = await call('ask', { originalPartnerReferenceNo: ref, serviceCode: '50', transactionDate: stamp(at) });
    if (status === 404) return { state: 'missing' };
    const one = must({ status, said });
    const state = STATES.get(one.latestTransactionStatus) ?? 'under_way';
    if (state === 'missing') return { state };
    const units = rupiah(one.amount) + (one.feeAmount ? rupiah(one.feeAmount) : 0n);
    return { state, units, theirs: one.originalReferenceNo, receipt: one.additionalInfo?.approvalCode };
  }
  async function history(from) {
    const rows = [];
    for (let page = 1; ; page++) {
      const span = { fromDateTime: stamp(from), toDateTime: stamp(clock() + 1000) };
      const { detailData } = must(await call('history', { ...span, pageSize: '100', pageNumber: String(page) }));
      rows.push(...detailData);
      if (detailData.length < 100) return rows;
    }
  }
  return {
    unit: 'IDR',
    places: 0,
    facts: { doubtMs: terms.doubtMs, margin: terms.margin, lateMs: terms.lateMs, shopSees: true },
    price: async (minor) => ({ units: BigInt(minor), perDollar: String(await rate()) }),
    async shop(code) {
      const { status, said } = await call('read', { partnerReferenceNo: fresh(), qrContent: code, scanTime: stamp(clock()) });
      if (status === 400 || status === 404) return null;
      const { merchantName, transactionAmount } = must({ status, said });
      const minor = rupiah(transactionAmount);
      return { name: merchantName, minor: minor === 0n ? null : String(minor) };
    },
    async pay(order) {
      const { ref, minor, code } = order;
      const body = { partnerReferenceNo: ref, amount: idr(minor), additionalInfo: { qrContent: code } };
      const { status } = await call('pay', body, numberOf('2', order));
      // Taken, and sometimes paid at once. What it is now, it says when it is asked. 409: an earlier question got there.
      return [200, 202, 409].includes(status) ? look(order) : { state: 'refused' };
    },
    ask: look,
    async balance() {
      const { accountInfos } = must(await call('balance', { partnerReferenceNo: fresh(), accountNo: keys.account }));
      return rupiah(accountInfos[0].availableBalance);
    },
    async added(since) {
      const rows = await history(since);
      return rows.filter((one) => one.type === 'TOPUP').map((one) => ({ ref: one.referenceNo, units: rupiah(one.amount) }));
    },
    till: {
      // There is no call that signs a shop up. The partner does it, and gives its numbers.
      shop: ({ owner }) => terms.shopOf?.(owner) ?? null,
      async bill({ bill, merchant, minor }) {
        // A code without an answer is lost, and nobody can have seen it. So each try has a number of its own.
        const number = `${bill}${String(clock()).slice(-9)}`;
        const body = { partnerReferenceNo: number, amount: idr(minor), merchantId: merchant, terminalId: 'A01', additionalInfo: { bill } };
        const { qrContent, referenceNo } = must(await call('make', body));
        return { code: qrContent, theirs: JSON.stringify([number, referenceNo]) };
      },
      async close({ theirs, merchant }) {
        const [partnerReferenceNo, referenceNo] = JSON.parse(theirs);
        must(await call('close', { partnerReferenceNo, referenceNo, merchantId: merchant }));
      },
      async paid({ theirs, merchant }) {
        const [originalPartnerReferenceNo, originalReferenceNo] = JSON.parse(theirs);
        const one = must(await call('ask', { originalPartnerReferenceNo, originalReferenceNo, serviceCode: '47', merchantId: merchant }));
        if (!['00', '04'].includes(one.latestTransactionStatus)) return null;
        return { at: Date.parse(one.paidTime), receipt: one.additionalInfo.approvalCode };
      },
      async refund(one) {
        const [originalPartnerReferenceNo, originalReferenceNo] = JSON.parse(one.of.theirs);
        const body = { originalPartnerReferenceNo, originalReferenceNo, partnerRefundNo: one.ref, refundAmount: idr(one.minor) };
        const { status } = await call('refund', { ...body, merchantId: one.of.merchant, reason: 'refund' }, numberOf('3', one));
        // 202: taken, and not done yet. 409: it has this number. What becomes of either stands in its list.
        if ([202, 409].includes(status)) throw Object.assign(new Unknown('it has this refund, and says no more'), { hasIt: true });
        return status === 200 ? 'done' : 'refused';
      },
      /** No call asks for a refund, so it is looked up in the list. */
      async refunded({ ref, at }) {
        const rows = await history(at - DAY);
        return rows.some((one) => one.type === 'REFUND' && one.partnerReferenceNo === ref) ? 'done' : 'missing';
      },
    },
    heard({ headers, raw }) {
      const [at, signature] = [String(headers['x-timestamp'] ?? ''), String(headers['x-signature'] ?? '')];
      if (!(Math.abs(clock() - Date.parse(at)) <= 300_000)) return null;
      const text = ['POST', '/call', hash(raw), at].join(':');
      const isIts = createVerify('RSA-SHA256').update(text).verify(keys.theirPublicKey, signature, 'base64');
      return isIts ? (JSON.parse(raw).originalPartnerReferenceNo ?? null) : null;
    },
  };
}
export { PATHS };
