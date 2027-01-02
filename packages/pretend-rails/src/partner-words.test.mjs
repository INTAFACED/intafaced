import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { recoverTypedDataAddress } from 'viem';
import { bankBook } from './bank-book.mjs';
import { partnerKey } from './partner-key.mjs';

const OWNER = '11111111-1111-4111-8111-111111111111';
const HOUSE = `0x${'ab'.repeat(20)}`;
const payment = (n, before) => ({ id: `0x${String(n).repeat(64)}`, contract: HOUSE, chain: 31337, before: new Date(before).toISOString() });
const MOVES = [
  ['from', 'address'],
  ['to', 'address'],
  ['value', 'uint256'],
  ['validAfter', 'uint256'],
  ['validBefore', 'uint256'],
  ['nonce', 'bytes32'],
].map(([name, type]) => ({ name, type }));

test('the partner gives its word on what its own book says, and gives back no dollar that it didn’t get', async () => {
  const at = { now: Date.UTC(2027, 0, 4, 5) };
  const key = partnerKey(new Uint8Array(32).fill(7), 'rupiah');
  const db = new DatabaseSync(':memory:');
  // A book from before each refund was kept with its number.
  db.exec('CREATE TABLE dollars(ref TEXT PRIMARY KEY,paid TEXT NOT NULL,units INTEGER NOT NULL,until INTEGER NOT NULL)');
  const book = bankBook(db, () => at.now, key.address());
  book.request({ op: 'claim', owner: OWNER, name: 'Kopi', city: 'Ubud' });
  const bill = (name) => {
    const { code } = book.request({ op: 'bill', owner: OWNER, bill: name, minor: '300000' });
    const { token } = book.request({ op: 'shop', code });
    const { enough: _, perDollar: __, wallet, ...price } = book.request({ op: 'quote', token, minor: '300000' });
    assert.equal(wallet, key.address());
    return { ...price, op: 'submit', code };
  };
  const word = async (said) => [
    said.state,
    said.sign?.primaryType,
    said.sign && (await recoverTypedDataAddress({ ...said.sign, signature: await key.sign(said.sign) })) === key.address(),
  ];
  const soon = at.now + 60_000;

  const first = { ...bill('B1234567890AB'), ref: 'paid', payment: payment(1, soon) };
  for (let n = 0; n < 2; n++) assert.deepEqual(await word(book.request(first)), ['arrived', 'Paid', true]);
  // The word belongs to the one payment it was asked for.
  assert.equal(book.request({ ...first, payment: payment(2, soon) }).state, 'conflict');
  assert.equal(book.request({ ...bill('B1234567890AD'), ref: 'other', payment: payment(1, soon) }).state, 'conflict');

  const second = { ...bill('B1234567890AC'), ref: 'late', payment: payment(3, at.now) };
  assert.deepEqual(await word(book.request(second)), ['cancelled', 'NotPaid', true]);
  assert.equal(book.request({ ...second, payment: payment(3, soon) }).state, 'cancelled');
  assert.deepEqual(await word(book.request({ op: 'cancel', ref: 'never', payment: payment(4, soon) })), ['cancelled', 'NotPaid', true]);
  assert.equal(book.request({ op: 'rupiah' }).balance, '49700000');

  const asks = (ref, units, more = {}) => {
    const { of = 'paid', elsewhere, ...message } = more;
    const until = String(Math.floor(at.now / 1000) + 600);
    const toSign = {
      domain: { name: 'USD Coin', version: '2', chainId: 31337, verifyingContract: HOUSE },
      types: { ReceiveWithAuthorization: MOVES },
      primaryType: 'ReceiveWithAuthorization',
      message: {
        from: key.address(),
        to: HOUSE,
        value: units,
        validAfter: '0',
        validBefore: until,
        nonce: `0x${'9'.repeat(64)}`,
        ...message,
      },
    };
    return book.request({ op: 'dollars', ref, of, elsewhere, toSign });
  };
  assert.equal(asks('back', '5400000'), null, 'the shop gave no rupiah back');
  book.request({ op: 'refund', ref: 'back', of: 'paid', owner: OWNER, minor: '100000' });
  assert.equal(asks('back', '5400000', { to: key.address() }), null, 'to somebody else');
  assert.equal(asks('back', '5400000', { from: HOUSE }), null, 'out of another wallet');
  assert.equal(asks('back', '5400000', { of: 'late' }), null, 'of a payment it never got');
  assert.ok(asks('back', '5400000').sign);
  assert.ok(asks('back', '5400000').sign, 'the same again after a lost answer');
  assert.equal(asks('back', '5400001'), null);
  const other = { nonce: `0x${'8'.repeat(64)}` };
  assert.equal(asks('back', '5400000', other), null, 'the same one under a second number while the first can still go');
  assert.equal(asks('back', '5400000', { nonce: undefined }), null, 'under no number');
  assert.ok(asks('back', '5400000').sign, 'the first one still');
  at.now += 1000;
  assert.equal(asks('back', '5400000'), null, 'a second one while the first can still go');
  assert.equal(asks('all', '16200000', { elsewhere: true }), null, 'more than it got');
  assert.ok(asks('all', '10799999', { elsewhere: true }).sign);
  // The contract shares out what was rounded by what came back before, so after another part the same refund can be one millionth more or less.
  at.now += 600_000;
  assert.equal(asks('back', '5400002'), null, 'another refund');
  assert.ok(asks('back', '5400001', other).sign, 'its time ran out, and its share moved by one');
  assert.equal(asks('back', '5400000'), null, 'two that can both still go');
  assert.equal(asks('more', '1', { elsewhere: true }), null, 'more than it got');
});
