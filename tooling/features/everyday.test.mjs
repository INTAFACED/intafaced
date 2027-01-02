// Everyday questions about practice money, somebody's first visit, feedback, the wide desk and QRIS have to reach the code that decides and its test.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answer, check, find, load, nearest, none } from './feature.mjs';

const world = await load();
/** The records a question leads to, the nearest first. */
const names = (asked) => {
  const hits = find(world, asked);
  return (hits.length ? hits : nearest(world, asked).map(({ f }) => f)).map((f) => f.name);
};
/** What is shown in full: the record itself, or the first guess with its decision and its test. */
const first = (asked) => {
  const hits = find(world, asked);
  return hits.length ? answer(world, hits[0], 'x') : none(world, asked).split('    full record:')[0];
};
const leads = (questions, name, ...evidence) => {
  for (const asked of questions) {
    assert.equal(names(asked)[0], name, asked);
    for (const one of evidence) assert.match(first(asked), one, asked);
  }
};

test('the records stand', () => assert.deepEqual(check(world), []));

test('which practice account is active leads to what hears it from the exchange, and the real one stays apart', () => {
  leads(
    ['which practice account is active', 'practice account', 'switch back to my earlier practice account'],
    'Practice account',
    /shared\/account-stands\.ts#accountHeard \(line \d+\)/,
    /venue-practice\/src\/runs\.ts#holds \(line \d+\)/,
    /account-turns\.test\.ts|venue-practice\/src\/runs\.test\.ts/,
  );
  assert.match(first('which practice account is active'), /account-turns\.test\.ts/);
  leads(['which demo account am I using', 'start over'], 'More dollars or a fresh start', /runs\.ts#holds \(line \d+\)/);
  leads(['real money lock', 'first real trade'], 'The real exchange');
  leads(['copy an account'], 'Look at a public account');
  leads(['practice exchange'], 'Live prices and practice exchange');
  // Real and practice in one question, and an account without either word: no single record may claim them.
  for (const asked of ['am I on the real or the practice account', 'active account']) {
    assert.deepEqual(find(world, asked), [], asked);
    assert.match(none(world, asked), /Only a guess/, asked);
  }
  assert.ok(names('am I on the real or the practice account').includes('The real exchange'));
});

test('onboarding and search are two subjects, and each of their records says where it decides', () => {
  const both = names('onboarding and search');
  for (const name of ['Search', 'Welcome tour', 'First visit']) assert.ok(both.includes(name), name);
  const said = none(world, 'onboarding and search');
  assert.match(said, /\n {2}Search .*\n {4}start: .*command\/rows\.ts#find\n/);
  assert.match(said, /\n {2}Welcome tour .*\n {4}start: .*asks-around\.ts#asksAround\n {4}proof: .*base\/around\.test\.ts\n/);
  assert.match(said, /\n {2}First visit .*\n {4}start: .*doors\.tsx#useDoorsOn\n {4}proof: .*first\/stays\.test\.tsx\n/);
  assert.deepEqual(names('onboarding').sort(), ['First visit', 'Welcome tour']);
});

test('the key for feedback isn’t one of the desk’s keys', () => {
  leads(
    ['the feedback keyboard shortcut', 'feedback shortcut', 'which key opens feedback', 'feedback hotkey'],
    'That was weird',
    /beta-tell-page\.js#isKey \(line \d+\)/,
    /beta-tell-page\.test\.mjs#KeyT/,
  );
  leads(['keyboard shortcuts', 'change a desk shortcut'], 'Desk keys');
});

test('a wide desk leads to what picks its width and the desk it begins on', () => {
  leads(
    ['wide trading desk', 'desk on a wide screen', 'which desk opens on an ultrawide', 'ultrawide desk layout'],
    'Desks and layout',
    /desks\.ts#widthOf \(line \d+\)/,
    /desks\.ts#beginsOn \(line \d+\)/,
    /boxes\/(store|workspaces)\.test\.ts/,
  );
  leads(['group desk'], 'A leader’s trading group');
});

test('the desk on the desktop is the desk, not the tour, its keys or a group’s', () => {
  leads(
    ['desktop trading desk', 'the desktop trading desk', 'desktop desk', 'desktop workspace'],
    'Desks and layout',
    /desks\.ts#widthOf \(line \d+\)/,
    /desks\.ts#beginsOn \(line \d+\)/,
    /boxes\/(store|workspaces)\.test\.ts/,
  );
  leads(['desktop tour', 'desktop onboarding'], 'Welcome tour');
  leads(['desk keys', 'desktop keyboard shortcuts'], 'Desk keys');
});

test('paying a shop’s QRIS code and taking a payment with one are two features', () => {
  leads(
    ['pay a QRIS shop', 'QRIS payment', 'scan a QRIS code to pay', 'paying an existing shop code'],
    'Pay a shop by QRIS',
    /bank\/shop\.rs#takes \(line \d+\)/,
    /bank\/shop\.rs#known_by \(line \d+\)/,
    /shop_(payments|number)_db\.rs|shop-pay\.test\.tsx|rooms\/pay\/bank\.test\.ts/,
  );
  leads(
    ['accept a QRIS payment', 'accept QRIS', 'receive a QRIS payment', 'receive QRIS', 'merchant accepts a QRIS payment'],
    'Your shop',
    /bank\/till\.rs#ask_came \(line \d+\)/,
    /till_db\.rs#one_bill_is_paid_once_and_its_shop_reads_rupiah_alone/,
  );
  for (const asked of ['accept a QRIS payment', 'receive a QRIS payment']) assert.doesNotMatch(first(asked), /bank\/shop\.rs#takes/, asked);
  leads(['QRIS refund'], 'Your shop');
  leads(['pay a merchant by QRIS'], 'Pay a shop by QRIS');
  leads(['take a payment'], 'Take a payment');
});
