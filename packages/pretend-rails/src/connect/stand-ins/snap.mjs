/** A stand-in for a partner that speaks SNAP (`formats/snap.mjs`, which says what of it was read and what is a guess). It knows a number only on the day
 * it came, as the standard has it: the next day it would pay the same one again. */
import { createHmac, createSign, createVerify, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readShopCode, writeShopCode } from '../../shops.mjs';
import { hash, PATHS, stamp } from '../formats/snap.mjs';
import { partnerBook, serve } from './book.mjs';

const SERVICES = { token: '73', make: '47', read: '48', pay: '50', ask: '51', refund: '78', close: '77', balance: '11', history: '12' };
const STATUS = { under_way: '03', paid: '00', failed: '06', back: '04' };
const idr = (units) => ({ value: `${units}.00`, currency: 'IDR' });
const minorOf = ({ value }) => /^([1-9]\d{0,11})\.00$/.exec(value)?.[1];
const pair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

export async function standIn({ clock, ...with_ }) {
  const [ours, its, stranger] = [pair(), pair(), pair()];
  const keys = {
    client: 'TEST_CLIENT',
    secret: randomBytes(32).toString('hex'),
    privateKey: ours.privateKey,
    channel: '95221',
    account: '0000000001',
    theirPublicKey: its.publicKey,
  };
  const bills = new Map();
  const refunds = new Map();
  const book = partnerBook({
    clock,
    places: 0,
    has: 90_000_000n,
    forgets: true,
    reads: (code) => bills.get(code)?.shop ?? readShopCode(code),
    ...with_,
  });
  const passes = new Map();
  const numbers = new Set();
  const dayOf = (at) => stamp(at).slice(0, 10);
  const payerOf = (code) => book.payments().find((one) => one.code === code && one.state === 'paid');
  const no = (status, last) => ({ status, last });
  const does = {
    make(q) {
      const minor = minorOf(q.amount);
      if (!minor) return no(400, '01');
      const id = `ID${q.merchantId.slice(-13).padStart(13, '0')}`;
      const code = writeShopCode({ id, name: 'Exam Shop', city: 'Jakarta' }, q.additionalInfo.bill, minor);
      const one = { code, q, theirs: randomUUID(), shop: { ...readShopCode(code), name: 'Exam Shop', minor, token: 'till' } };
      bills.set(code, one);
      return { qrContent: code, referenceNo: one.theirs, partnerReferenceNo: q.partnerReferenceNo };
    },
    read(q) {
      const shop = book.read(q.qrContent);
      if (!shop) return no(404, '08');
      return { merchantName: shop.name, transactionAmount: idr(shop.minor ?? '0'), merchantInfos: [] };
    },
    pay(q) {
      const { one, no: why } = book.pay({ ref: q.partnerReferenceNo, code: q.additionalInfo.qrContent, minor: minorOf(q.amount) });
      if (why) return { known: no(409, '01'), short: no(403, '14'), shop: no(404, '08') }[why];
      one.code = q.additionalInfo.qrContent;
      return { referenceNo: one.id, partnerReferenceNo: one.ref, amount: idr(one.minor) };
    },
    ask(q) {
      if (q.serviceCode === '47') {
        const bill = [...bills.values()].find((one) => one.theirs === q.originalReferenceNo);
        const payer = bill && payerOf(bill.code);
        if (!bill) return no(404, '01');
        return payer
          ? { latestTransactionStatus: '00', paidTime: stamp(payer.at), additionalInfo: { approvalCode: payer.receipt } }
          : { latestTransactionStatus: '01' };
      }
      const one = book.find(q.originalPartnerReferenceNo, Date.parse(q.transactionDate));
      if (!one) return no(404, '01');
      const receipt = one.state === 'paid' ? { approvalCode: one.receipt } : {};
      return {
        originalReferenceNo: one.id,
        latestTransactionStatus: STATUS[one.state],
        amount: idr(one.minor),
        feeAmount: idr(one.units - BigInt(one.minor)),
        additionalInfo: receipt,
      };
    },
    refund(q) {
      const bill = [...bills.values()].find((one) => one.theirs === q.originalReferenceNo);
      const payer = bill && payerOf(bill.code);
      const minor = minorOf(q.refundAmount);
      if (!payer || !minor) return no(404, '01');
      const key = `${q.partnerRefundNo} ${dayOf(clock())}`;
      if (refunds.has(key)) return no(409, '01');
      const given = [...refunds.values()].filter((one) => one.of === payer).reduce((all, one) => all + BigInt(one.minor), 0n);
      if (given + BigInt(minor) > BigInt(payer.minor)) return no(403, '02');
      refunds.set(key, { ref: q.partnerRefundNo, of: payer, minor, at: clock() });
      book.gives(payer, BigInt(minor));
      return { partnerRefundNo: q.partnerRefundNo, refundAmount: idr(minor), refundTime: stamp(clock()) };
    },
    close: (q) => ({ partnerReferenceNo: q.partnerReferenceNo }),
    balance: () => ({ accountInfos: [{ balanceType: 'Cash', availableBalance: idr(book.balance()) }] }),
    history(q) {
      const all = [
        ...book.added().map((one) => ({ type: 'TOPUP', referenceNo: one.id, amount: idr(one.units), at: one.at })),
        ...[...refunds.values()].map((one) => ({ type: 'REFUND', partnerReferenceNo: one.ref, amount: idr(one.minor), at: one.at })),
      ].filter((one) => one.at >= Date.parse(q.fromDateTime) && one.at <= Date.parse(q.toDateTime));
      const from = (Number(q.pageNumber) - 1) * Number(q.pageSize);
      return { detailData: all.slice(from, from + Number(q.pageSize)).map(({ at, ...one }) => ({ ...one, dateTime: stamp(at) })) };
    },
  };
  const server = await serve(book, ({ method, url, headers, raw }) => {
    const what = Object.keys(PATHS).find((one) => PATHS[one] === url.pathname);
    const tell = (status, last, more = {}) => ({
      status,
      body: {
        responseCode: `${status}${SERVICES[what] ?? '00'}${last}`,
        responseMessage: status === 200 ? 'Successful' : 'Refused',
        ...more,
      },
    });
    if (!what || method !== 'POST') return tell(404, '00');
    const at = String(headers['x-timestamp'] ?? '');
    const isNow = Math.abs(clock() - Date.parse(at)) <= 300_000;
    const signature = String(headers['x-signature'] ?? '');
    if (what === 'token') {
      const isOurs = createVerify('RSA-SHA256').update(`${keys.client}|${at}`).verify(ours.publicKey, signature, 'base64');
      if (!isNow || !isOurs || headers['x-client-key'] !== keys.client) return tell(401, '00');
      const token = randomBytes(24).toString('hex');
      passes.set(token, clock() + 900_000);
      return tell(200, '00', { accessToken: token, tokenType: 'BearerToken', expiresIn: '900' });
    }
    const bearer = String(headers.authorization ?? '').replace(/^Bearer /, '');
    const right = createHmac('sha512', keys.secret)
      .update(['POST', url.pathname, bearer, hash(raw), at].join(':'))
      .digest('base64');
    if (!isNow || !(passes.get(bearer) > clock()) || signature !== right) return tell(401, '01');
    const number = `${headers['x-external-id']} ${dayOf(clock())}`;
    if (!/^\d{1,36} /.test(number) || headers['channel-id'] !== keys.channel) return tell(400, '01');
    if (numbers.has(number)) return tell(409, '00');
    numbers.add(number);
    const { status = 200, last = '00', ...said } = does[what](JSON.parse(raw));
    return { ...tell(status, last, said), op: { pay: 'submit', refund: 'refund' }[what] };
  });
  const call = (ref, state = '00', who) => {
    const raw = JSON.stringify({ originalPartnerReferenceNo: ref, latestTransactionStatus: state });
    const at = stamp(clock());
    const text = ['POST', '/call', hash(raw), at].join(':');
    const key = who === undefined ? its.privateKey : stranger.privateKey;
    return { raw, headers: { 'x-timestamp': at, 'x-signature': createSign('RSA-SHA256').update(text).sign(key, 'base64') } };
  };
  let signed = 0;
  /** It signs a shop up when somebody there has looked at it, and gives its numbers. */
  const shopOf = () => ({ number: `ID${String(++signed).padStart(13, '0')}`, merchant: String(signed).padStart(13, '0') });
  return { ...server, keys, book, call, terms: { shopOf }, rate: () => Promise.resolve(book.rate) };
}
