// Catches: our books and our own wallet are called equal although an amount, an asset, a time or a transfer differs, or nobody could read one.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareFeeWallet, exact, plain, readBooks } from './fee-wallet.mjs';

const PLACE = 'treasury-wallet:test-chain:rewards';
const WALLET = `0x${'c'.repeat(40)}`;
const BUILDER = `0x${'b'.repeat(40)}`;
const at = (minute) => `2027-01-01T14:${String(minute).padStart(2, '0')}:00.000Z`;
const known = (value) => ({ known: true, value });

/** One transfer in our books: what left the exchange, and the three places it went to. */
const move = (id, reference, minute, { to = PLACE, amount = '40', asset = 'USDC', fee = '1', network = '0.25' } = {}) => {
  const leg = (owner, direction, size) => ({
    ...{ id, reason: 'treasury.own_funds.moved', reference, reverses: '', at: at(minute) },
    ...{ owner, asset, direction, amount: size },
  });
  return [
    leg('venue-builder-account:test-venue', 'debit', plain(exact(amount) + exact(fee) + exact(network))),
    leg(to, 'credit', amount),
    leg('own-funds-cost:venue-withdrawal-fee:test-venue', 'credit', fee),
    leg('own-funds-cost:network-fee:test-chain', 'credit', network),
  ];
};
const takenBack = (id, entries, minute) =>
  entries.map((one) => ({
    ...one,
    ...{ id, reason: 'operator.reversal', reference: '', reverses: one.id, at: at(minute) },
    direction: one.direction === 'debit' ? 'credit' : 'debit',
  }));
const sent = (nonce, txHash, minute, more = {}) => ({
  ...{ nonce, txHash, status: 'done', asset: 'USDC', amount: '40.25', fee: known('1'), networkFee: known('0.25') },
  ...{ destination: WALLET, requestedAt: at(minute), ...more },
});
const arrived = (arrivalId, minute, more = {}) => ({
  arrivalId,
  kind: 'deposit',
  asset: 'USDC',
  amount: '40',
  arrivedAt: at(minute),
  ...more,
});

/** Two transfers of 40, and 250.000001 that lay there before; 83.5 was claimed and 1 is still at the exchange. */
const good = () => ({
  start: { at: at(1), balances: [{ asset: 'USDC', total: '250.000001' }], seen: ['before'] },
  wallet: {
    address: WALLET,
    balances: [{ asset: 'USDC', total: '330.000001' }],
    arrivals: [arrived('before', 0, { amount: '250.000001' }), arrived('0x1', 3), arrived('0x2', 6)],
    departures: [],
  },
  venue: {
    builder: BUILDER,
    earned: [{ asset: 'USDC', earned: '84', unclaimed: '0.5' }],
    claims: [{ claimId: 'c1', builder: BUILDER, asset: 'USDC', amount: '83.5' }],
    balances: [{ asset: 'USDC', total: '1' }],
    withdrawals: [sent('1', '0x1', 2), sent('2', '0x2', 5)],
  },
  books: {
    place: PLACE,
    entries: [...move('a', '0x1', 4), ...move('b', '0x2', 7)],
    balances: [{ asset: 'USDC', total: '-80.000000000000000000' }],
  },
});
const after = (change) => {
  const all = good();
  change(all);
  return compareFeeWallet(all);
};
const UNIT = '40.000000000000000001';

test('what the wallet held before, the transfers and their fees add up to the last digit', () => {
  const { state, why, assets } = compareFeeWallet(good());
  assert.deepEqual([state, why], ['agree', []]);
  const words = Object.fromEntries(Object.entries(assets.USDC).map(([what, amount]) => [what, plain(amount)]));
  assert.deepEqual(words, {
    ...{ before: '250.000001', earned: '84', claimed: '83.5', lying: '1' },
    ...{ costs: '2.5', arrived: '80', booked: '80', holds: '330.000001' },
  });
});

test('the same read again gives the same answer and changes nothing it was given', () => {
  const all = good();
  const [first, second] = [compareFeeWallet(all), compareFeeWallet(all)];
  assert.deepEqual(first, second);
  assert.deepEqual(all, good());
});

const DIFFER = {
  'one unit more in our books': ({ books }) => (books.entries[1].amount = UNIT),
  'one unit more in our books, and as much less in the next transfer': ({ books }) => {
    books.entries[1].amount = UNIT;
    books.entries[5].amount = '39.999999999999999999';
  },
  'one unit less in the wallet': ({ wallet }) => (wallet.balances[0].total = '330.000000999999999999'),
  'one unit more in what lay there before': ({ start }) => (start.balances[0].total = '250.000001000000000001'),
  'one unit more sent than arrived': ({ venue }) => (venue.withdrawals[0].amount = '40.250000000000000001'),
  'one unit more as a fee': ({ books }) => (books.entries[2].amount = '1.000000000000000001'),
  'one unit more still at the exchange': ({ venue }) => (venue.balances[0].total = '1.000000000000000001'),
  "one unit more in the ledger's own balance": ({ books }) => (books.balances[0].total = '-80.000000000000000001'),
  'a transfer our books have forgotten': ({ books }) => books.entries.splice(4),
  'a transfer booked twice': ({ books }) => books.entries.push(...move('c', '0x2', 8)),
  'a transfer booked that never was': ({ books }) => books.entries.push(...move('c', '0x3', 8)),
  'a transfer that never reached the wallet': ({ wallet }) => wallet.arrivals.pop(),
  'a transfer under the name of another': ({ books }) => books.entries.splice(4, 4, ...move('b', '0x1', 7)),
  'a transfer booked to another wallet': ({ books }) => books.entries.splice(4, 4, ...move('b', '0x2', 7, { to: 'treasury-wallet:x:y' })),
  'a transfer that went to another address': ({ venue }) => (venue.withdrawals[1].destination = BUILDER),
  'the right amount in another asset': ({ books }) => books.entries.splice(4, 4, ...move('b', '0x2', 7, { asset: 'USDT' })),
  'booked before it arrived': ({ books }) => books.entries.splice(4, 4, ...move('b', '0x2', 5)),
  'arrived before it was sent': ({ venue }) => (venue.withdrawals[1].requestedAt = at(7)),
  'a good transfer taken back in our books': ({ books }) => books.entries.push(...takenBack('r', books.entries.slice(4), 8)),
  'less arrived than was sent, and our books follow the wallet': ({ wallet, books }) => {
    wallet.arrivals[2].amount = '39.999999999999999999';
    wallet.balances[0].total = '330.000000999999999999';
    books.entries.splice(4, 4, ...move('b', '0x2', 7, { amount: '39.999999999999999999' }));
    books.balances[0].total = '-79.999999999999999999';
  },
  'sent for nothing, and it never arrived': ({ venue }) => {
    venue.withdrawals.push(sent('3', '0x3', 8, { amount: '0.5', fee: known('0'), networkFee: known('0') }));
    venue.balances[0].total = '0.5';
  },
  'taken back before it was booked': ({ books }) => {
    const wrong = move('c', '0x3', 8);
    books.entries.push(...wrong, ...takenBack('r', wrong, 7));
  },
  'money that left the wallet, which still holds it': ({ wallet }) =>
    wallet.departures.push({ departureId: 'out', asset: 'USDC', amount: '5' }),
  'money that left the wallet and is in no book': ({ wallet }) => {
    wallet.departures.push({ departureId: 'out', asset: 'USDC', amount: '5' });
    wallet.balances[0].total = '325.000001';
  },
};
for (const [words, change] of Object.entries(DIFFER))
  test(`caught: ${words}`, () => {
    const { state, why } = after(change);
    assert.equal(state, 'differ', why.join('; '));
    assert.ok(why.length > 0);
  });

const UNKNOWN = {
  'the wallet does not answer': (all) => (all.wallet = null),
  'the exchange does not answer': (all) => (all.venue = null),
  'our books do not answer': (all) => (all.books = null),
  'nobody counted what lay there before': (all) => (all.start = null),
  'nothing answers at all': (all) => Object.keys(all).forEach((side) => (all[side] = null)),
  'the exchange does not say what we earned': ({ venue }) => (venue.earned = null),
  'a transfer the exchange no longer finds': ({ venue }) => (venue.withdrawals[1] = null),
  'a fee that is not known': ({ venue }) => (venue.withdrawals[0].fee = { known: false }),
  'a network fee that is not known': ({ venue }) => (venue.withdrawals[0].networkFee = { known: false }),
  'a fee that is not known, of a transfer on its way': ({ venue }) =>
    venue.withdrawals.push(sent('3', undefined, 8, { status: 'pending', amount: '0', fee: { known: false } })),
  'a transfer on its way that is listed twice': ({ venue }) => {
    const going = sent('3', undefined, 8, { status: 'pending', amount: '0', fee: known('0') });
    venue.withdrawals.push(going, going);
  },
  'a transfer without a name': ({ venue }) => venue.withdrawals.push({ status: 'failed' }),
  'a transfer that names no transaction': ({ venue, wallet }) => {
    delete venue.withdrawals[1].txHash;
    wallet.arrivals.pop();
  },
  'a transfer without a time': ({ venue }) => delete venue.withdrawals[0].requestedAt,
  'what left the wallet can’t be read': ({ wallet }) => (wallet.departures = null),
  'nothing of an asset without a name': ({ wallet }) => wallet.balances.push({ total: '0' }),
  'a wallet without an address, and nothing moved yet': ({ wallet, venue, books }) => {
    wallet.address = '';
    wallet.arrivals.splice(1);
    wallet.balances[0].total = '250.000001';
    venue.withdrawals = [];
    venue.balances[0].total = '83.5';
    books.entries = [];
    books.balances = [];
  },
  'books that name no wallet': ({ books }) => (books.place = ''),
  'an entry without a direction': ({ books }) => (books.entries[0].direction = ''),
  'an arrival that names no transaction': ({ wallet, venue }) => {
    delete wallet.arrivals[2].arrivalId;
    venue.withdrawals[1].txHash = undefined;
  },
  'an address that is not known': ({ venue }) => (venue.withdrawals[0].destination = null),
  'an amount that is no exact one': ({ wallet }) => (wallet.balances[0].total = 330.000001),
  'an amount with more digits than we count': ({ wallet }) => (wallet.arrivals[1].amount = '40.0000000000000000001'),
  'an empty amount': ({ books }) => (books.balances[0].total = ''),
  'an arrival without a time': ({ wallet }) => delete wallet.arrivals[1].arrivedAt,
  'an arrival without an asset': ({ wallet }) => delete wallet.arrivals[1].asset,
  'an arrival older than the count before it': ({ wallet }) => (wallet.arrivals[1].arrivedAt = at(0)),
  'an arrival nobody sent from the exchange': ({ wallet }) => {
    wallet.arrivals.push(arrived('0x9', 8, { amount: '5' }));
    wallet.balances[0].total = '335.000001';
  },
  'two sums under one transaction': ({ wallet }) => wallet.arrivals.push(arrived('0x2', 6, { amount: '0' })),
  'two assets under one transaction': ({ wallet }) => wallet.arrivals.push(arrived('0x2', 6, { asset: 'USDT' })),
  'two transfers under one transaction': ({ venue }) => venue.withdrawals.push(sent('3', '0x2', 5)),
  'a claim that holds more than our fee': ({ venue }) => (venue.earned[0].earned = '83.499999999999999999'),
  'a claim of somebody else': ({ venue }) => (venue.claims[0].builder = WALLET),
  'an asset that is listed twice': ({ wallet }) => wallet.balances.push({ asset: 'USDC', total: '0' }),
  'an entry on our wallet that names no transfer': ({ books }) => (books.entries[1].reference = ''),
};
for (const [words, change] of Object.entries(UNKNOWN))
  test(`unknown, and no pass: ${words}`, () => {
    const { state, why, assets } = after(change);
    assert.equal(state, 'unknown', why.join('; '));
    assert.equal(assets, null, 'no amount is given for what is not known');
  });

test('a booking that was wrong and was taken back leaves nothing behind', () => {
  const { state, why } = after(({ books }) => {
    const wrong = move('c', '0x3', 8);
    books.entries.push(...wrong, ...takenBack('r', wrong, 9));
  });
  assert.deepEqual([state, why], ['agree', []]);
});

test('a transfer taken back by mistake and put back counts once', () => {
  const put = (again) => (all) => {
    const first = takenBack('r', all.books.entries.slice(4), 8);
    all.books.entries.push(...first, ...takenBack('p', first, 9), ...(again ? takenBack('q', first, 10) : []));
  };
  assert.deepEqual([after(put(false)).state, after(put(false)).why], ['agree', []]);
  assert.equal(after(put(true)).state, 'differ');
});

test('a transfer still on its way is out of the exchange and in nobody’s wallet yet', () => {
  const going = ({ venue }) => {
    venue.withdrawals.push(sent('3', undefined, 8, { status: 'pending', amount: '0.5', fee: known('0.25') }));
    venue.balances[0].total = '0.25';
  };
  assert.equal(after(going).state, 'agree');
  const early = after((all) => (going(all), all.books.entries.push(...move('c', '0x3', 9, { amount: '0.25' }))));
  assert.equal(early.state, 'differ');
});

test('our books are read in one moment, and what is planted is rolled back with it', () => {
  let asked;
  const rows = [
    ['entry', 'a', 'treasury.own_funds.moved', '0x1', '', at(4), PLACE, 'USDC', 'credit', '40.000000000000000000'],
    ['balance', 'USDC', '-40.000000000000000000'],
  ];
  const books = readBooks((text) => ((asked = text), rows), 'test-chain:rewards', 'PLANTED;');
  assert.match(asked, /^BEGIN ISOLATION LEVEL REPEATABLE READ;\nPLANTED;\n[^]*\nROLLBACK;$/);
  assert.deepEqual(books.balances, [{ asset: 'USDC', total: '-40.000000000000000000' }]);
  assert.equal(books.entries[0].reference, '0x1');
  assert.throws(() => readBooks(() => [], "x'; DROP"), /no name of a wallet/);
});
