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

test('what a first amount means, what the line after an order says and where a new panel lands lead to what decides it', () => {
  leads(
    ['first order', 'first order size', 'is the first amount what I buy or what I lose'],
    'First order',
    /base\/use-loss-unit\.ts#useLossUnit \(line \d+\)/,
    /base\/first-order\.ts#firstAmounts \(line \d+\)/,
    /(first-order|loss-unit)\.test\.tsx|stranger\.test\.ts/,
  );
  leads(['first order as a stranger'], 'First order', /never-ordered\.ts#useStranger \(line \d+\)/);
  leads(
    ['order receipt line', 'what does the receipt say after my order filled', 'stop missing after my order'],
    'What was sent',
    /sent\/line\.ts#useLine \(line \d+\)/,
    /sent\/judged\.ts#useJudged \(line \d+\)/,
    /sent\/sent\.test\.tsx/,
  );
  // With a decision named, a guess shows no other code of the same record: the one about another account has to be among them.
  leads(['order went wrong after I switched accounts'], 'What was sent', /start: .*account-scope\.ts#useElsewhere\n/);
  leads(
    ['add a panel', 'where does a new panel land'],
    'Desks and layout',
    /boxes\/places\.ts#places \(line \d+\)/,
    /boxes\/store\.ts#suited \(line \d+\)/,
    /boxes\/layout\.ts#add \(line \d+\)/,
    /boxes\/(places|store)\.test\.ts/,
  );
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

const LOST = [
    'The wallet went quiet after I pressed send. Did my friend get paid already?',
    'my wallet froze after I tapped send, did my friend receive it',
    'Was my friend paid? The wallet said nothing after I pressed send',
    'I pressed send and heard nothing back. Was my friend paid twice?',
  ],
  PRACTICE = [
    'How can I see which of my accounts is being used for practice?',
    'what account is used for practice',
    'see which account I use for practice',
  ],
  MOST = [
    'Show the most I can pay a friend today',
    'how much can I send a friend today',
    'what is the most I can send to a friend today',
    'what is my daily limit for paying a friend',
  ];

test('whether a friend was paid leads to what waits, asks and sends again, and getting back in keeps its own record', () => {
  leads(
    LOST,
    'Pay a person',
    /live\/pay\/index\.ts#deliver \(line \d+\)/,
    /live\/pay\/index\.ts#resend \(line \d+\)/,
    /live\/pay\/index\.ts#itemOfWaiting \(line \d+\)/,
    /proof: .*(live\/pay\/pay|svc-personal-pay\/test\/[\w-]+)\.test\.ts\n/,
  );
  assert.match(first(LOST[0]), /proof: .*live\/pay\/pay\.test\.ts\n/);
  leads(['pay a friend', 'payment status'], 'Pay a person');
  leads(
    ['how do I get back in after I forgot my password', 'I pressed the recovery link, did it work', 'I am locked out of my account'],
    'Get back in',
  );
  leads(['how do I get paid by a customer', 'can I get paid by invoice'], 'Get paid');
  leads(['what do I earn when I bring a friend'], 'Bring a friend');
});

test('the account used for practice isn’t a question about who can get in, nor about the exchange', () => {
  leads(PRACTICE, 'Practice account', /account-stands\.ts#accountHeard \(line \d+\)/, /proof: .*account-turns\.test\.ts\n/);
  leads(['which devices are signed in to my account', 'which passkeys can open my account'], 'Account and security');
  leads(['which exchange is used for practice', 'is this the practice exchange or the real one'], 'Live prices and practice exchange');
});

test('the most somebody can pay today leads to the sum of their limit and its test, apart from what they can spend', () => {
  leads(
    MOST,
    'Pay a person',
    /live\/pay\/index\.ts#keepsOf \(line \d+\)/,
    /money-contract\/src\/rules\.ts#leftIn \(line \d+\)/,
    /proof: .*live\/pay\/pay\.test\.ts\n/,
  );
  // Without a friend in it, "much" and "still" alone led to what an order can still trade.
  leads(
    ['how much can I still pay today', 'how much am I still allowed to pay today'],
    'Pay a person',
    /money-contract\/src\/rules\.ts#leftIn \(line \d+\)/,
  );
  leads(['how much can still trade', 'what can still trade'], 'TWAP orders from another app');
  // The limit has a page of its own, so it stays in sight beside the payment.
  assert.ok(names('what is my daily limit for paying a friend').includes('What can leave'));
  leads(
    ['raise my daily spending limit'],
    'What can leave',
    /rules\.ts#leftIn \(line \d+\)/,
    /rules\.ts#withDay \(line \d+\)/,
    /limits\.test\.ts|svc-money\/test\/day\.test\.ts/,
  );
  leads(['how much can I spend today'], 'You can spend');
});

test('new records whose sentences share a question’s words by chance don’t come before the one it is about', () => {
  for (const [questions, name] of [
    [LOST, 'Pay a person'],
    [PRACTICE, 'Practice account'],
    [MOST, 'Pay a person'],
  ])
    for (const asked of questions) {
      const tides = (n) => ({
        name: `Harbour tides ${n}`,
        for: 'Says when a boat can leave.',
        never: [asked],
        code: [],
        proof: [],
        path: `tides-${n}.feature.ts`,
      });
      const near = (many) =>
        nearest({ ...world, features: [...Array.from({ length: many }, (_, n) => tides(n)), ...world.features] }, asked).map(
          ({ f }) => f.name,
        );
      assert.equal(near(1)[0], name, asked);
      assert.doesNotMatch(near(5)[0], /Harbour tides/, asked);
    }
});

test('money a friend should have got is a payment, and a limit that was asked for by name comes before a word it shares', () => {
  leads(
    [
      'did my friend get the money, the wallet never answered',
      'I sent my friend money and the wallet went silent, has it been paid',
      'has the money reached my friend, the wallet stopped responding',
      'my friend says the money never came',
    ],
    'Pay a person',
    /live\/pay\/index\.ts#deliver \(line \d+\)/,
    /live\/pay\/index\.ts#itemOfWaiting \(line \d+\)/,
    /proof: .*(live\/pay\/pay|svc-personal-pay\/test\/paying)\.test\.ts\n/,
  );
  // Nobody said which daily limit, so the payments' and the vault's both stand, before the price after a stopped order.
  for (const asked of ['How much of my daily limit is left', 'have I used up my daily limit', 'remaining daily limit'])
    assert.deepEqual(names(asked).slice(0, 2).sort(), ['Protected money', 'What can leave'], asked);
  leads(['how much of my daily loss limit is left'], 'Own rules');
  leads(['how much is left on my card limit'], 'Card');
});

test('the vault, a blocked trade, a lost wallet answer and getting back in keep their own records', () => {
  leads(
    [
      'daily limit of my vault',
      'how much of my vault allowance is left',
      'put money in a vault with a friend as guardian',
      'a friend agrees to my vault limit',
      'is my protected money safe',
    ],
    'Protected money',
  );
  leads(
    [
      'what did my daily limit save me',
      'what happened to the trade my daily limit blocked',
      'how far did the price go after my limit stopped the order',
    ],
    'Held back by your limit',
  );
  leads(['the wallet never answered after I sent usdc to an address'], 'Send to an address');
  leads(['I forgot my password and my money is in there'], 'Get back in');
});

test('whether a payment to a friend arrived or is final leads to what the server decides and its tests, beside the retry and the limit', () => {
  const [pay, ...others] = find(world, 'Pay a person');
  assert.deepEqual(others, []);
  const said = answer(world, pay, 'x');
  const part = (title) => said.split(`${title}\n`)[1]?.split(/\n(?=\S)/)[0] ?? '';
  for (const ref of [
    // What the network shows, when it can't be undone, and the two answers made of it. A link has its own.
    'services/svc-personal-pay/src/network.ts#paymentAt',
    'services/svc-personal-pay/src/watch.ts#forGood',
    'services/svc-personal-pay/src/views.ts#stateOf',
    'services/svc-personal-pay/src/views.ts#linkOf',
    'services/svc-personal-pay/src/outcomes.ts#outcomeOf',
    'apps/customer/src/next/live/pay/index.ts#deliver',
    'apps/customer/src/next/live/pay/index.ts#resend',
    'packages/money-contract/src/rules.ts#leftIn',
  ])
    assert.match(part('DECISIONS IN THIS RECORD'), new RegExp(`^  ${ref.replaceAll('.', '\\.')} \\(line \\d+\\)$`, 'm'), ref);
  // A lost answer that is asked about and paid once, and a block that is taken back before the payment is final.
  for (const [path, title] of [
    ['services/svc-personal-pay/test/paying.test.ts', 'an answer that got lost: asked about under the same id, sent again, and paid once'],
    [
      'services/svc-personal-pay/test/two-nodes.test.ts',
      'a payment is paid for good only when its own block is under the last one that nothing can take back',
    ],
  ]) {
    assert.ok(said.split('PROOF THAT EXISTS')[1].includes(`\n  ${path}\n`), path);
    assert.ok(world.read(path).includes(`it('${title}'`), title);
  }
});

test('a payment that repeats leads to who pays it, a person or the bank, and an order spread over time stays a trade', () => {
  leads(
    ['recurring payments', 'scheduled payment', 'schedule a payment', 'standing order', 'repeat payment', 'recurring payment to a friend'],
    'Pay a person',
    /svc-personal-pay\/src\/repeats\.ts#createRepeat \(line \d+\)/,
    /svc-personal-pay\/test\/paying\.test\.ts/,
  );
  assert.ok(world.read('services/svc-personal-pay/test/paying.test.ts').includes("it('repeats: each payment goes out in its time"));
  leads(
    ['scheduled bank transfer', 'recurring bank transfer', 'bank standing order', 'schedules', 'transfer between my spaces every week'],
    'Bank money',
    /svc-bank\/src\/transfers\/schedules\.rs#run_due \(line \d+\)/,
    /svc-bank\/tests\/transfers_schedules_db\.rs/,
  );
  leads(['place order'], 'Order ticket');
  leads(['scheduled order', 'edit a scheduled order', 'scheduled trade'], 'TWAP orders from another app');
  leads(['recurring buy', 'recurring actions', 'dca bot'], 'Plans of an own agent');
});

test('a payment to a bank account leads to its bill and not to the schedule between spaces, and says that no screen offers weekly', () => {
  const BILL = [
    /bank\/mod\.rs#schedule \(line \d+\)/,
    /bank\/monthly\.rs#extend \(line \d+\)/,
    /bank\/monthly\.rs#stop \(line \d+\)/,
    /svc-bank\/tests\/automations_pay_yourself_db\/monthly\.rs/,
    /once or monthly; no screen offers weekly/,
  ];
  const starts = (asked) => /(?:start: |DECISIONS IN THIS RECORD\n {2})(\S+)/.exec(first(asked))?.[1];
  for (const asked of [
    'pay a bank account every week',
    'pay a bank account every month',
    'weekly bank payment',
    'bank standing order',
    'scheduled bank transfer',
    'recurring bank transfer',
  ]) {
    leads([asked], 'Bank money', ...BILL);
    assert.equal(starts(asked), 'crates/svc-bank/src/automations/bank/mod.rs#schedule', asked);
  }
  leads(['stop my monthly bank bill'], 'Bank money', ...BILL);
  // From one space to another stays with its own scheduler and its tests.
  assert.equal(starts('transfer between my spaces every week'), 'crates/svc-bank/src/transfers/schedules.rs#run_due');
  assert.match(first('transfer between my spaces every week'), /proof: .*transfers_schedules_db\.rs\n/);
  assert.equal(starts('move money between spaces'), 'crates/svc-bank/src/spaces/space.rs#named_spaces');
  leads(['spaces', 'shared pot'], 'Bank money', /svc-bank\/tests\/spaces_db\.rs/);
  leads(['add money from my bank account', 'bank deposit'], 'Adding money from a bank');
  leads(['monthly rent', 'pay my rent every month'], 'Payday');
});

test('stopping the next payment leads to what stops a repeat and its test, and stopping a trade doesn’t', () => {
  leads(
    ['how do I stop the next payment', 'stop the next payment', 'stop a repeat payment'],
    'Pay a person',
    /svc-personal-pay\/src\/repeats\.ts#createRepeat \(line \d+\)/,
    /svc-personal-pay\/src\/repeats\.ts#stopRepeat \(line \d+\)/,
    /svc-personal-pay\/test\/known-faults\.test\.ts#REPEAT_STOP/,
  );
  assert.match(first('how do I stop the next payment'), /start: .*repeats\.ts#stopRepeat\n/);
  leads(['cancel recurring payment'], 'Pay a person', /repeats\.ts#stopRepeat \(line \d+\)/);
  assert.ok(world.read('services/svc-personal-pay/test/known-faults.test.ts').includes("it('a stopped repeat stays stopped"));
  leads(['pay a friend every week'], 'Pay a person', /start: .*live\/pay\/index\.ts#deliver\n/);
  leads(['move a stop', 'how do I stop my order'], 'Stop and target');
  leads(['skip a month', 'stop a bill'], 'Payday');
});
