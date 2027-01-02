// The judge of transfers is right about what it accuses and about what it lets pass. `node --test tooling/bombadil/moved.test.mjs`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hearsMoves, judgeMoves, late, micro, underway, unseen } from './moved.mjs';

const [OWNER, DOOR, FRIEND, DOLLAR] = ['a', 'd', 'f', '0'].map((c) => `0x${c.repeat(40)}`);
const yes = (words, review, at = 1000) => ({ how: 'hold', words, review, at });
const one = (way, to, amount, more = {}) => ({ name: 'a', way, to, amount: micro(amount), at: 3000, ...more });
const told = (more) => judgeMoves({ yes: [], sent: [], left: [], owner: OWNER, door: DOOR, ...more }).map(({ rule }) => rule);
const pays = yes('Hold to send $4.27', `Send to this address $4.27 ${FRIEND.toUpperCase().replace('0X', '0x')} Leaves $4.27`);
const sent = one('pay', FRIEND, '4.27');

test('one yes sends dollars once, and a second payment under another name has none', () => {
  assert.deepEqual(told({ yes: [pays], sent: [sent], left: [sent] }), []);
  assert.deepEqual(told({ yes: [pays], sent: [sent, { ...sent, name: 'b' }] }), ['movesOnlyAfterYes']);
  assert.deepEqual(told({ sent: [sent] }), ['movesOnlyAfterYes']);
});
test('a yes to withdraw is none to pay somebody, and a yes to an order is none at all', () => {
  assert.deepEqual(told({ yes: [yes('Hold to withdraw $4.27', 'Withdraw $4.27')], sent: [sent] }), ['movesOnlyAfterYes']);
  const stop = yes('Hold to move stop loss', 'Move stop loss · BTC long Stop loss at 57,000 −$20.00');
  assert.deepEqual(told({ yes: [stop], sent: [one('in', DOOR, '20')] }), ['movesOnlyAfterYes'], 'a stop that is moved moves no dollars');
  const dollars = (words) => told({ yes: [yes(words, 'Move to trading $20.00')], sent: [one('in', DOOR, '20')] });
  for (const words of ['Hold to move $20.00', 'Hold to move 20.00 USDC', 'Hold to move all of it']) assert.deepEqual(dollars(words), []);
  assert.deepEqual(told({ yes: [yes('Hold to long BTC', `$4.27 ${FRIEND}`)], sent: [sent] }), ['movesOnlyAfterYes']);
});
test('the same one sent again after a lost answer is no second one, unless the dollars leave twice', () => {
  const again = { ...sent, at: 60_000 };
  assert.deepEqual(told({ yes: [pays], sent: [sent, again], left: [sent] }), []);
  assert.deepEqual(told({ yes: [pays], sent: [sent, again], left: [sent, sent] }), ['leavesOnce']);
  assert.deepEqual(told({ yes: [pays], sent: [sent], left: [sent, one('in', DOOR, '9')] }), ['leavesOnce']);
});
test('one from the run before may arrive in this one', () => assert.deepEqual(told({ before: [sent], left: [sent] }), []));
test('what an earlier run sent excuses nothing once it has left, nor does what never went', () => {
  const again = { ...sent, name: 'b' };
  assert.deepEqual(late([sent], [sent]), []);
  assert.deepEqual(late([sent, again], [sent]), [again]);
  assert.deepEqual(told({ before: late([sent], [sent]), yes: [pays], sent: [again], left: [again, again] }), ['leavesOnce']);
  const lost = { ...sent, went: 'never arrived' };
  assert.deepEqual(told({ before: [lost], left: [sent] }), ['leavesOnce']);
  assert.deepEqual(told({ yes: [pays], sent: [lost, { ...sent, went: 'accepted, answer lost' }], left: [sent] }), []);
  // It went, and only the question about it got lost: it can still leave in the next game.
  const went = { ...sent, went: 'accepted, answer lost' };
  assert.deepEqual(told({ before: late([went, lost], []), left: [sent] }), []);
  assert.deepEqual(told({ before: late([went, lost], []), left: [sent, sent] }), ['leavesOnce']);
});
test('another amount or another place than the review said is told', () => {
  assert.deepEqual(told({ yes: [pays], sent: [one('pay', FRIEND, '4.28')] }), ['reviewedIsMoved']);
  assert.deepEqual(told({ yes: [pays], sent: [one('pay', DOOR, '4.27')] }), ['reviewedIsMoved']);
  const out = yes('Hold to withdraw $1,250.005', 'Withdraw to your wallet $1,250.005');
  assert.deepEqual(told({ yes: [out], sent: [one('out', OWNER, '1250.005')] }), []);
  // To an address that isn't theirs takes a yes to send, and the whole address.
  assert.deepEqual(told({ yes: [out], sent: [one('out', FRIEND, '1250.005')] }), ['movesOnlyAfterYes']);
  assert.deepEqual(told({ yes: [pays], sent: [one('out', FRIEND, '4.27')] }), []);
  assert.deepEqual(told({ yes: [yes('Hold to move $20.00', 'Move to trading')], sent: [one('in', FRIEND, '20')] }), ['reviewedIsMoved']);
});
test('one that waited for its signature is held against the review it came from', () => {
  const line = (place, amount = '$4.27') => yes('Sign it', `${amount} waits for your signature From your wallet to ${place} Sign it`, 2500);
  const short = '0xffff…ffff';
  assert.deepEqual(told({ yes: [pays, line(short)], sent: [sent] }), []);
  // In whole cents, and after the fee.
  const small = yes('Hold to send $0.371', `Send $0.371 to ${FRIEND}`);
  assert.deepEqual(told({ yes: [small, line(short, '$0.37')], sent: [one('pay', FRIEND, '0.371')] }), []);
  const out = yes('Hold to withdraw $250.00', 'Withdraw to your wallet Leaves $250.00 Fee $1.00 Arrives $249.00');
  const signs = yes('Sign it', '$249.00 waits for your signature From trading to your wallet, after the $1.00 fee', 2500);
  assert.deepEqual(told({ yes: [out, signs], sent: [one('out', OWNER, '250')] }), []);
  assert.deepEqual(told({ yes: [out, signs], sent: [one('out', OWNER, '251')] }), ['reviewedIsMoved']);
  assert.deepEqual(told({ yes: [pays, line('0xdddd…dddd')], sent: [sent] }), ['reviewedIsMoved'], 'the line names somebody else');
  assert.deepEqual(told({ yes: [line(short)], sent: [sent] }), ['reviewedIsMoved'], 'no review said the whole address');
  const again = { ...sent, name: 'b' };
  const twice = [pays, line(short), { ...line(short), at: 2600 }];
  assert.deepEqual(told({ yes: twice, sent: [sent, again] }), ['reviewedIsMoved'], 'one review lets one go');
});
test('each way out is heard as what it is', () => {
  const word = (hex) => hex.padStart(64, '0');
  const data = `0xa9059cbb${word(DOOR.slice(2))}${word((20_000_000).toString(16))}${word('1')}`;
  const hears = hearsMoves({ parse: () => ({ to: DOLLAR, nonce: 3, data }), door: DOOR, dollar: DOLLAR });
  assert.deepEqual(hears('/api/protocol/trpc/embeddedWallet.send', { signed: '0x02' }), {
    name: `3:${data}`,
    way: 'in',
    to: DOOR,
    amount: 20_000_000n,
  });
  assert.equal(hears('/api/people-pay/v1/sends', { id: 'p-1', to: FRIEND, amount: '4.27' }), null);
  assert.deepEqual(hears('/api/people-pay/v1/payments/p-1/sign', {}), { name: 'p-1', way: 'pay', to: FRIEND, amount: 4_270_000n });
  const intent = { kind: 'withdraw', amount: '60', destination: OWNER, withdrawalKey: 'w' };
  assert.equal(hears('/api/v1/venue/prepare', { intent }), null);
  assert.deepEqual(hears('/api/v1/venue/submit', { actionKey: 'w' }), { name: 'w', way: 'out', to: OWNER, amount: 60_000_000n });
  assert.equal(hears('/api/v1/venue/submit', { actionKey: 'an order' }), null);
});
test('what is on its way is what left and has not come, and what nobody saw leave is named apart', () => {
  const left = [one('out', OWNER, '60'), one('in', DOOR, '25'), sent];
  assert.deepEqual(underway({ left, arrived: 0n, credited: micro('25') }, OWNER), { out: micro('60'), in: 0n });
  // Catches: $11 that were paid to somebody straight out of trading stood on their way to the wallet for good (2 Jan 2027).
  const both = [one('out', OWNER, '60', { fee: micro('1') }), one('out', FRIEND, '12', { fee: micro('1') })];
  assert.deepEqual(underway({ left: both, arrived: 0n, credited: 0n }, OWNER), { out: micro('59'), in: 0n });
  assert.deepEqual(underway({ left: both, arrived: micro('59'), credited: 0n }, OWNER), { out: 0n, in: 0n });
  assert.equal(unseen([sent, { ...sent, name: 'b' }], left, 'pay'), micro('4.27'));
  assert.equal(unseen([sent, sent], left, 'pay'), 0n);
});
