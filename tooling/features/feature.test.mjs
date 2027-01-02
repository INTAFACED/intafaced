// What the gate on the feature records has to catch, each planted once in the repository as it stands.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import {
  answer,
  check,
  drawnFor,
  find,
  ofFile,
  listsOf,
  guide,
  load,
  manualOf,
  nearest,
  NEXT,
  none,
  pageHint,
  screensOf,
  wordsOf,
} from './feature.mjs';

const world = await load();
/** The repository with one file changed, or gone. Nothing is written. */
const planted = ({ edit = {}, gone = [], ...more }) => {
  const read = (path) => (path in edit ? edit[path](world.read(path)) : world.read(path)),
    exists = (path) => !gone.includes(path) && world.exists(path);
  return { ...world, read, exists, lists: listsOf(read, world.files), pages: manualOf(read, world.files), ...more };
};
const trailing = world.features.find((f) => f.name === 'Trailing stop');

test('the repository as it stands passes', () => assert.deepEqual(check(world), []));

test('a panel without a record fails, and the message says what to write', () => {
  const kinds = `${NEXT}/ui/desk/boxes/kinds.ts`,
    wrong = check(
      planted({
        edit: {
          [kinds]: (s) => s.replace("  chart: kind('Chart'", "  tides: kind('Tides', true, 300, 100, 500, 300),\n  chart: kind('Chart'"),
        },
      }),
    );
  assert.equal(wrong.length, 1);
  assert.match(
    wrong[0],
    /the panel "tides" has no record.*panels: \['tides'\].*feature\.ts beside its code: for, never, reads, changes, on, code, proof/,
  );
});

test('a proof file that is gone fails, and the message names it', () => {
  const wrong = check(planted({ gone: [trailing.proof[0]] }));
  assert.ok(
    wrong.some(
      (w) => w.startsWith(trailing.path) && w.includes(`${trailing.proof[0]} is gone. Name the test that guards it now, or write one`),
    ),
    wrong.join('\n'),
  );
});

test('an action and a room without a record fail', () => {
  const plug = `${NEXT}/plug.ts`,
    house = `${NEXT}/base/house.ts`,
    wrong = check(
      planted({
        edit: {
          [plug]: (s) => s.replace("{ do: 'flip'", "{ do: 'juggle' } | { do: 'flip'"),
          [house]: (s) => s.replace("  'desk',", "  'attic',\n  'desk',"),
        },
      }),
    );
  assert.equal(wrong.filter((w) => w.includes('the action "plug:juggle" has no record')).length, 1);
  assert.equal(wrong.filter((w) => w.includes('the room "attic" has no record')).length, 1);
});

test('a feature that moves money says what else has to agree, another one doesn’t, and a place there that is gone fails', () => {
  const said = (name) =>
    answer(
      world,
      world.features.find((f) => f.name === name),
      'x',
    );
  assert.match(said('Card'), /MONEY THAT MOVES OR IS SPENT[^]*own\.ts#books: another account opened in between/);
  assert.match(said('Card'), /READS spendable[^\n]*\n {2}worked out in: .*room\.rs#of_card/);
  assert.doesNotMatch(said('Close a trade'), /MONEY THAT MOVES/);
  const lost = 'services/svc-notify/src/events.ts';
  assert.ok(check(planted({ gone: [lost] })).some((w) => w.includes(`money: ${lost} is gone`)));
});

test('a promise that a rule of the robot holds says so, and the line under it stands only where an order, protection or money changes', () => {
  const said = (name, rules = world.rules) =>
    answer(
      { ...world, rules },
      world.features.find((f) => f.name === name),
      'x',
    );
  const MARK = / \(Bombadil tries to break this each night\)$/gm;
  const once = said('One-click trading');
  assert.match(once, /^ {2}One press is one order, double or not\. \(Bombadil tries to break this each night\)$/m);
  assert.match(once, /^ {2}Never above their own largest order[^(\n]*$/m);
  const [, tried, all] = /^Bombadil tries (\d+) of (\d+)\. What it doesn’t try, try yourself\..*bombadil\.mjs --branch <branch>$/m.exec(
    once,
  );
  assert.deepEqual([Number(tried), Number(all)], [once.match(MARK).length, 6]);
  assert.match(said('One-click trading', {}), /^Bombadil tries 0 of 6\./m);
  // Home only shows money, so its promise is marked and nothing more is said.
  assert.match(said('Home'), /^ {2}One dollar counts once\. \(Bombadil/m);
  assert.doesNotMatch(said('Home'), /^Bombadil tries/m);
  assert.doesNotMatch(said('Desk keys'), /Bombadil/);
});

test('a file says what the robot plays of a change there, and marks the promises it tries', () => {
  // From another folder too: which file is meant is no matter of where somebody stands.
  const ask = (file, cwd = world.root) =>
    execFileSync(process.execPath, [`${world.root}/tooling/features/feature.mjs`, file], { cwd, encoding: 'utf8' });
  const engine = ask(`${NEXT}/live/orders/engine.ts`);
  assert.match(engine, /^BOMBADIL PLAYS a change here in its pull request: Desk, Phone\. It tries only the promises marked so\./m);
  assert.match(engine, /never: One press is one order, double or not\. \(Bombadil tries to break this each night\)$/m);
  assert.match(engine, /never: Never above their own largest order[^(\n]*$/m);
  const plan = ask('live/orders/plan.ts', `${world.root}/tooling`);
  assert.match(plan, /^BOMBADIL PLAYS a change here in its pull request: Desk, Phone, Money rooms\./m);
  assert.match(plan, /never: A stop never leaves with its order without a word\. \(Bombadil tries to break this each night\)$/m);
  assert.match(ask('docs/agents/day.md'), /^BOMBADIL PLAYS nothing for a change here\.\nNo record names it\./m);
});

test('a rule of the robot that names a promise in other words, or a record that is gone, fails', () => {
  const oneClick = `${NEXT}/ui/desk/one-click.feature.ts`,
    keeps = (...pair) => check({ ...world, rules: { aRule: { keeps: [pair] } } });
  assert.deepEqual(keeps(oneClick, 'One press is one order, double or not.'), []);
  assert.match(keeps(oneClick, 'One press is one order.').join(), /aRule keeps "One press is one order\.", and .* promises that no more/);
  assert.match(keeps('apps/gone.feature.ts', 'One press is one order.').join(), /there is no record apps\/gone\.feature\.ts/);
  const reworded = world.features.map((f) => (f.path === oneClick ? { ...f, never: f.never.map((n) => `${n} `) } : f));
  assert.ok(check({ ...world, features: reworded }).some((w) => w.includes('sentOnlyAfterYes keeps')));
});

test('what limits an order names every way that sends one, read from the code', () => {
  const said = answer(
    world,
    world.features.find((f) => f.name === 'Own rules'),
    'x',
  );
  for (const file of ['own-agent-trading', 'venue-convert', 'agent-orders', 'strategy-door'])
    assert.match(said, new RegExp(`every way an order leaves[^\\n]*${file}\\.ts`));
  assert.doesNotMatch(said, /every way an order leaves[^\n]*testkit/);
  const blind = { ...world.waysIn, order: { ...world.waysIn.order, found: ['nobody.says(', 'x'] } };
  assert.ok(check(planted({ waysIn: blind })).some((w) => w.includes('hardly any service holds "nobody.says("')));
});

test('a service that no record names fails', () => {
  const wrong = check(planted({ services: [...world.services, 'services/svc-tides'] }));
  assert.equal(wrong.length, 1);
  assert.match(wrong[0], /^services\/svc-tides: no record names it.*services\/svc-tides\/<name>\.feature\.ts/);
});

test('a list that can’t be read any more fails instead of passing empty', () => {
  const wrong = check(planted({ edit: { [`${NEXT}/ui/desk/boxes/kinds.ts`]: (s) => s.replace('KINDS =', 'BOXES =') } }));
  assert.ok(wrong.some((w) => w.includes('only 0 panels could be read there')));
});

test('a record that is too long, names a lost function, a made-up state or no test fails', () => {
  const bad = {
      ...trailing,
      name: 'Bad',
      called: [],
      for: 'word '.repeat(81),
      code: [`${NEXT}/base/cover.ts#gone`],
      reads: ['weather'],
      proof: [`${NEXT}/base/cover.ts`],
    },
    wrong = check(planted({ features: [...world.features, bad] })).join('\n');
  for (const says of [/words in for, never and note/, /cover\.ts has no gone any more/, /no state "weather"/, /is no test and no walk/])
    assert.match(wrong, says);
});

test('one asks by any of its names and gets every place that has to agree', () => {
  const named = (asked) => find(world, asked).map((f) => f.name);
  assert.deepEqual(named('close positions'), ['Close a trade']);
  assert.deepEqual(named('options chain'), []);
  assert.deepEqual(named('close positions on the phone'), ['Close a trade']);
  for (const [asked, name] of Object.entries({
    'auto-sell': 'Stop and target',
    'auto-close': 'Stop and target',
    offline: 'Lost connection',
    'welcome tour': 'Welcome tour',
    'public payment page': 'Public payment page',
    'wallet card': 'Wallets',
    'spread an order over time': 'Spread orders',
  }))
    assert.deepEqual(named(asked), [name], asked);
  for (const asked of ['trailing stop', 'Trailing stops', 'trail']) assert.ok(find(world, asked).includes(trailing), asked);
  assert.ok(wordsOf(trailing) <= 80);
  const said = answer(world, trailing, 'TEST');
  for (const part of [
    'services/svc-trade/src/venue/protections.ts',
    'live/orders/guards.ts#guardsOf',
    'base/cover.ts#coverOf',
    'urgent-notice-math.ts',
  ])
    assert.ok(said.includes(part), part);
});

test('a record says where it lives on the desktop and on the phone, and can’t say it wrongly', () => {
  const wrong = (on) => {
      const { on: _, ...rest } = trailing;
      return check(planted({ features: world.features.map((f) => (f === trailing ? { ...rest, ...(on && { on }) } : f)) })).join('\n');
    },
    { desktop, phone } = trailing.on;
  assert.equal(wrong({ desktop, phone }), '');
  for (const on of [undefined, {}, { desktop }, { desktop, phone, tablet: phone }, { desktop, phone: ['x'] }])
    assert.match(wrong(on), /has to say where it lives: on: \{ desktop/);
  assert.match(wrong({ desktop, phone: 'later' }), /later is gone\. Name the phone’s file, or say "not on the phone"/);
  assert.match(wrong({ desktop, phone: `${NEXT}/ui/phone/forms.tsx#NoSuchForm` }), /has no NoSuchForm any more/);
  assert.match(wrong({ desktop, phone: desktop }), /is a file of the big screen/);
  assert.match(wrong({ desktop: 'not on the desktop', phone }), /says "not on the desktop", and \S+ is a screen there/);
  const phones = world.features.find((f) => f.name === 'Your real trades'),
    said = check(
      planted({
        features: world.features.map((f) => (f === phones ? { ...f, on: { ...f.on, phone: 'not on the phone' } } : f)),
      }),
    );
  assert.deepEqual(said, [`${phones.path}: it says "not on the phone", and ${NEXT}/ui/phone/real.tsx is a screen there`]);
  assert.match(
    answer(world, trailing, 'x'),
    /ON THE DESKTOP ui\/desk\/parts\/TrailField\.tsx\nON THE PHONE ui\/phone\/forms\.tsx#ExitForm/,
  );
});

test('a feature names its page in the manual, and a page about a feature that is gone fails', () => {
  const page = `${NEXT}/manual/pages/stop.ts`;
  assert.match(answer(world, trailing, 'now'), /ITS PAGE IN THE MANUAL.*\n  \/manual\/stop-loss in /);
  const wrong = check(
    planted({ edit: { [page]: (s) => s.replace("'Trailing stop', 'Stop to entry", "'Following stop', 'Stop to entry") } }),
  );
  assert.deepEqual(
    wrong.map((w) => w.startsWith(page) && w.includes('there is no feature "Following stop" any more')),
    [true],
  );
});

test('a file names the features it belongs to, and the shared state it works out', () => {
  assert.ok(ofFile(world, 'services/svc-trade/src/venue/protections.ts').starts.includes(trailing));
  assert.ok(ofFile(world, `${NEXT}/base/cover.ts`).states.includes('protection'));
  assert.deepEqual(ofFile(world, 'README.md').starts, []);
});

test('no screen is said only of what no person can reach', () => {
  const said = (name) =>
    /part that exists has no screen|No screen of the app/.test(
      answer(
        world,
        world.features.find((f) => f.name === name),
        'x',
      ),
    );
  for (const name of ['Stop and target', 'Watchlist', 'Ladder of orders', 'Test an idea', 'Close a trade'])
    assert.equal(said(name), false, name);
  assert.equal(said('Profit lock'), true);
  const listed = world.features.filter((f) => f.panels?.length || f.rooms?.length || f.does?.length);
  assert.deepEqual(
    listed.filter((f) => !screensOf(world, f).length || said(f.name)).map((f) => f.name),
    [],
  );
});

test('two features never have one name, and may share a word to ask with', () => {
  const twin = (more) => check({ ...world, features: [...world.features, { ...trailing, path: `${NEXT}/twin.feature.ts`, ...more }] });
  assert.match(
    twin({ called: [] }).join('\n'),
    /twin\.feature\.ts: "Trailing stop" is what .*trailing-stop\.feature\.ts is called already/,
  );
  assert.match(twin({ name: 'Trail', called: [] }).join('\n'), /is called already/);
  const other = { name: 'Tide stop', called: ['trailing'] };
  assert.deepEqual(twin(other), []);
  assert.equal(find({ features: [...world.features, { ...trailing, ...other }] }, 'trailing').length, 2);
});

test('the lists for the people’s guide hold every panel under the name the desk shows', () => {
  const lists = guide(world);
  assert.match(lists, /\*\*Depth, Trade flow, Large trades, Volume by price\.\*\* /);
  assert.equal(lists.match(/^- \*\*([^*]+)\.\*\*/gm).flatMap((x) => x.split(',')).length, world.lists.panels.has.length);
  assert.match(lists, /\*\*Shift\+H\*\* close half/);
});

test('words that only stand inside a record are not taken for its name', () => {
  const tide = { ...trailing, name: 'Tide table', called: ['ebb'], for: 'Says when the harbour floods.' },
    names = (asked, onlyNames) => find({ features: [tide] }, asked, onlyNames).map((f) => f.name);
  assert.deepEqual(names('harbour floods', true), []);
  assert.deepEqual(names('harbour floods'), ['Tide table']);
  assert.deepEqual(names('ebb', true), ['Tide table']);
});

test('a sentence that no record is called by gets a guess with a place to start and its proof, and is never taken for a name', () => {
  for (const [asked, name] of [
    ['what amount can still fill while my spread is running', 'Spread orders'],
    ['send money to a friend by their name', 'Pay a person'],
    ['where do we keep the drawings somebody made on a chart', 'Chart'],
  ]) {
    assert.deepEqual(find(world, asked), [], asked);
    const said = none(world, asked).split('\n'),
      at = said.findIndex((line) => line.startsWith(`  ${name} (`)),
      record = world.features.find((f) => f.name === name);
    assert.match(said[0], /^No record is called .* That does not mean it isn’t built\.$/);
    assert.match(said[1], /^The nearest records\. Only a guess/);
    assert.ok(at > 1, `${asked}: ${said.join('\n')}`);
    assert.ok(record.code.includes(said[at + 1].replace('    start: ', '')), said[at + 1]);
    assert.ok(record.proof.includes(said[at + 2].replace('    proof: ', '')), said[at + 2]);
    assert.ok(said.filter((line) => line.startsWith('    start: ')).length <= 5);
  }
  assert.doesNotMatch(none(world, 'volcano eruption forecast'), /nearest|start:|proof:/);
});

test('a word said again, or one that only asks, makes no record nearer', () => {
  const tide = { ...trailing, name: 'Tide table', called: [], for: 'Says when the harbour floods.', never: [] },
    boat = { ...tide, name: 'Boat', for: 'Carries a lantern and an anchor past the harbour.' },
    near = (asked) => nearest({ features: [tide, boat] }, asked).map(({ f, words }) => [f.name, words]);
  const once = [
    ['Boat', ['lantern', 'anchor']],
    ['Tide table', ['flood']],
  ];
  assert.deepEqual(near('lantern anchor floods'), once);
  assert.deepEqual(near('floods lantern anchor floods flood floods')[0], once[0]);
  assert.deepEqual(find({ features: [tide, boat] }, 'harbour harbour harbour', true), []);
  assert.deepEqual(near('what does somebody say when'), [['Tide table', ['say']]]);
  assert.deepEqual(near('when'), []);
});

test('a guess names only what stands: no place that is gone, and none made up', () => {
  const only = (more) =>
    none(planted({ features: [{ ...trailing, name: 'Tide table', for: 'Says when the harbour floods.', ...more }] }), 'harbour volcano');
  assert.match(
    only({ code: ['gone.ts', trailing.code[0]], proof: ['gone.test.ts', trailing.proof[0]] }),
    new RegExp(`start: ${trailing.code[0]}\n {4}proof: ${trailing.proof[0]}\n`),
  );
  assert.match(
    only({ code: ['gone.ts'], proof: undefined }),
    /start: no place that exists is recorded\n {4}proof: none that exists is recorded\n/,
  );
});

test('a whole name in a question outranks an incidental word, without matching parts of words', () => {
  const guess = (asked) => nearest(world, asked)[0]?.f.name;
  assert.equal(guess('what happens to price alerts when I close my laptop'), 'Price alerts');
  assert.equal(guess('where do I see what is still running on my exchange TWAP'), 'TWAP orders from another app');
  assert.equal(guess('which bank payment did my partner return'), 'Adding money from a bank');
  assert.equal(nearest(world, 'riverbank payments').find((x) => x.f.name === 'Adding money from a bank')?.named ?? false, false);
});

test('an embedded feature name can qualify a different decision, with proof from one matching test title', () => {
  const result = none(world, 'spread: remove stop loss and cancel the rest');
  const first = result.split('    full record:')[0];
  assert.match(first, /\n  Spread orders .*\n    start: .*venue-algo\.ts#lastStop\n    proof: .*still-trades\.test\.ts\n/);
  assert.match(first, /decision: .*#withoutStops/);
  assert.match(first, /also test: .*\/venue\/spread\.test\.ts/);
  assert.equal(nearest(world, 'available money with open orders')[0].f.name, 'You can spend');
  assert.equal(nearest(world, 'move a stop loss')[0].f.name, 'Stop and target');
});

test('a detail missing from the records can lead to its app code, without guessing from one word or a partial match', () => {
  const source = {
    [`${NEXT}/receipt.ts`]: 'function downloadReceipt() {}',
    [`${NEXT}/receipt.test.ts`]: 'The receipt downloads.',
    [`${NEXT}/other.ts`]: 'downloads downloads downloads prereceipts',
    [`${NEXT}/other.feature.ts`]: 'download receipt',
    [`${NEXT}/laws-source.test.ts`]: 'download receipt',
  };
  const ask = (q) => none({ files: Object.keys(source), read: (path) => source[path], features: [], grep: () => [] }, q);
  const said = ask('Where do receipts download?');
  assert.match(said, /\/receipt\.ts /);
  assert.match(said, /\/receipt\.test\.ts /);
  assert.doesNotMatch(said, /other|laws-source/);
  assert.doesNotMatch(ask('download download'), /receipt\.ts/);
  assert.doesNotMatch(ask('receipt downloaders'), /receipt\.ts/);
});

test('a question separates the decision from its screens, dependencies and unrun checks', () => {
  const spread = none(world, 'what happens to a spread if its stop is removed?');
  assert.match(spread, /Only a guess.*not run/);
  assert.match(spread, /decision: services\/svc-trade\/src\/venue\/venue-algo.ts#tick \(line \d+\)/);
  assert.match(spread, /decision: packages\/venue-practice\/src\/venue.ts#spreadPiece/);
  assert.match(spread, /decision: .*still-trades.ts#withoutStops/);
  assert.match(spread, /screens: .*Ticket.tsx.*phone\/forms.tsx/);
  assert.match(spread, /depends on: .*protection/);
  assert.match(spread, /changes order · readers: .+/);
  assert.match(spread, /still-trades.test.ts/);
  assert.match(spread, /also test: services\/svc-trade\/src\/venue\/spread.test.ts/);
  assert.doesNotMatch(spread, /decision: .*\.test\.|decision: .*\/ui\//);

  const lost = none(world, 'can the venue retry an order after a timeout?');
  assert.match(lost, /decision: .*user-venue-door.ts#retryOrderSlot/);
  assert.match(lost, /decision: .*user-venue-door.ts#settleUnanswered/);
  assert.match(lost, /related code: .*engine.ts#askAll/);
  assert.match(lost, /related code: packages\/venue-contracts\/src\/user-venue.ts#VenueSubmitOutcome/);
  assert.match(lost, /proof: .*user-venue-door\.(send-once|retry-refused).test.ts/);
});

test('the command keeps file and name lookup separate from missing paths and uncertain wording', () => {
  const ask = (...args) => execFileSync(process.execPath, ['tooling/features/feature.mjs', ...args], { cwd: world.root, encoding: 'utf8' });
  const sum = ask('available', 'money');
  assert.match(sum, /No record is called/);
  assert.match(sum, /DECISIONS IN THIS RECORD[^]*spend-now.ts#goesNow[^]*pockets.ts#spendable/);
  assert.match(sum, /A CHANGE HERE REACHES, closest first: .*Money.* and \d+ more: pnpm feature --state spendable/);
  assert.match(sum, /not run by this command[^]*one-figure.test.tsx/);
  assert.match(ask('base/spend-now.ts#goesNow'), /DECISION for You can spend: .*#goesNow/);
  assert.match(ask('services/svc-trade/src/nothing-here.ts'), /^File not found: .*No feature inferred\.\n$/);
});

test('an old decision reference that survives only as a call is refused and never printed as a decision', () => {
  const file = 'services/svc-trade/src/venue/venue-algo.ts';
  const changed = planted({ edit: { [file]: (s) => s.replace('private async lastStop(', 'private async replacement(') } });
  assert.match(check(changed).join('\n'), /decides: .*lastStop/);
  const record = changed.features.find((f) => f.name === 'Spread orders');
  const result = answer(changed, record, 'changed').split('START HERE')[0];
  assert.match(result, /#tick/);
  assert.doesNotMatch(result, /#lastStop/);
});

test('an exact phrase in a screen still allows independent service, crate, package and test leads', () => {
  const screen = NEXT + '/ui/desk/Tides.tsx';
  const source = {
    [screen]: 'harbour tide',
    'services/svc-pier/src/timing.ts': 'function harbourTides() {}',
    'crates/svc-pier/src/lib.rs': 'fn harbour_tide() {}',
    'packages/pier/src/height.ts': 'export const harbourTide = 0',
    'packages/pier/src/height.test.ts': 'test("harbour tides")',
    'tooling/features/feature.test.mjs': 'harbour tide',
  };
  const result = none(
    {
      files: Object.keys(source),
      read: (path) => source[path],
      features: [],
      grep: () => [[screen], ['tooling/features/feature.test.mjs']],
    },
    'harbour tide',
  );
  assert.match(result, /Exact text only.*unknown/);
  assert.match(result, /Possible leads.*not run/);
  for (const path of Object.keys(source).slice(1, -1)) assert.ok(result.includes(path), path);
  assert.doesNotMatch(result, /decision:|feature.test.mjs/);
});

/** The records a question reaches, with what each of them names. A direct hit prints the whole record, and a guess its decisions. */
const reached = (asked) => {
  const hits = find(world, asked);
  return hits.length ? hits : [nearest(world, asked)[0]?.f].filter(Boolean);
};
const decided = (name) => {
  const said = answer(
      world,
      world.features.find((f) => f.name === name),
      'x',
    ),
    part = (title) => new RegExp(`^${title}.*\\n((?: {2}.*\\n)*)`, 'm').exec(said)?.[1] ?? '';
  return { decisions: part('DECISIONS IN THIS RECORD'), proof: part('PROOF THAT EXISTS'), know: part('KNOW') };
};

test('an assistant’s proposal, the owner’s yes and its end are told apart from trading permission and from a run', () => {
  for (const asked of [
    'Your AI',
    'withdraw an approval from my AI',
    'who approves what the assistant proposes',
    'is a proposal the same as permission',
    'can my assistant trade without my yes',
  ])
    assert.deepEqual(
      reached(asked).map((f) => f.name),
      ['Your AI'],
      asked,
    );
  const { decisions, proof, know } = decided('Your AI');
  for (const name of ['propose', 'decide', 'reviewNow'])
    assert.match(decisions, new RegExp(`/assistant-jobs\\.ts#${name} \\(line \\d+\\)`));
  assert.match(decisions, /end-access\.ts#endAccess/);
  assert.doesNotMatch(decisions, /runState|matchesReview|access\.ts#createAccess/);
  assert.match(know, /Neither trades/);
  for (const path of ['services/svc-identity/src/agents/assistant-jobs.pg.test.ts', `${NEXT}/base/assistant-run.test.ts`])
    assert.ok(proof.includes(path), path);
  // The bare words fit both permissions, so both are shown.
  for (const asked of ['approve', 'approval'])
    assert.deepEqual(
      reached(asked)
        .map((f) => f.name)
        .sort(),
      ['Trading permission', 'Your AI'],
      asked,
    );
  assert.deepEqual(
    reached('allow trading').map((f) => f.name),
    ['Trading permission'],
  );
});

test('what can still trade leads to the sum that knows the open size, and not only to what is left of an order', () => {
  const both = ['Spread orders', 'TWAP orders from another app'];
  for (const asked of ['what can still trade', 'how much can still trade', 'remaining orders'])
    assert.deepEqual(
      reached(asked)
        .map((f) => f.name)
        .sort(),
      both,
      asked,
    );
  for (const asked of ['how much can still trade in a reduce-only spread', 'largest amount that can still trade reduce only'])
    assert.ok(both.includes(reached(asked)[0].name), asked);
  for (const name of both) {
    assert.match(decided(name).decisions, /still-trades\.ts#effects \(line \d+\)/, name);
    assert.match(decided(name).proof, /still-trades\.test\.ts/, name);
  }
  assert.match(decided('TWAP orders from another app').know, /`twapLeft`: unfilled size\. `effects`: what can still trade/);
  for (const asked of ['what can I spend', 'how much can I spend', 'how much money can I spend today'])
    assert.deepEqual(
      reached(asked).map((f) => f.name),
      ['You can spend'],
      asked,
    );
});

test('a wallet’s lost answer leads to what keeps a payment from going twice, apart from a payment by name', () => {
  for (const asked of ['wallet answer lost', 'lost wallet answer'])
    assert.deepEqual(
      reached(asked)
        .map((f) => f.name)
        .sort(),
      ['Orders from the own wallet', 'Send to an address'],
      asked,
    );
  for (const asked of ['my wallet never answered after I sent money', 'the wallet closed before it answered, was my transfer sent twice'])
    assert.equal(reached(asked)[0].name, 'Send to an address', asked);
  const { decisions, proof } = decided('Send to an address');
  assert.match(decisions, /sending\/send\.ts#heldBy \(line \d+\)/);
  assert.match(proof, /real-app\/next-next-day-venue\.pw\.mjs/);
  assert.doesNotMatch(decided('Pay a person').proof, /next-next-day-venue/);
  assert.deepEqual(
    reached('send to a friend').map((f) => f.name),
    ['Pay a person'],
  );
});

test('a refund in dollars and one in rupiah have their own decisions, and the bare word shows every kind', () => {
  assert.deepEqual(
    reached('refund')
      .map((f) => f.name)
      .sort(),
    ['Get paid', 'Take a payment', 'Your shop'],
  );
  for (const asked of ['partial purchase refund', 'buyer wants part of the purchase back'])
    assert.deepEqual(
      reached(asked).map((f) => f.name),
      ['Get paid'],
      asked,
    );
  assert.deepEqual(
    reached('QRIS refund').map((f) => f.name),
    ['Your shop'],
  );
  const { decisions, proof } = decided('Get paid');
  assert.match(decisions, /packages\/money-contract\/src\/rules\.ts#goesBack \(line \d+\)/);
  assert.match(decisions, /services\/svc-money\/src\/watch\.ts#refunds \(line \d+\)/);
  assert.match(proof, /services\/svc-money\/test\/one-number\.test\.ts/);
  const rupiah = answer(
    world,
    world.features.find((f) => f.name === 'Your shop'),
    'x',
  );
  assert.match(rupiah, /bank\/refund\.rs#refund/);
  assert.match(rupiah, /shop_refunds_db\.rs/);
  assert.doesNotMatch(rupiah, /goesBack|one-number/);
  // The same record holds more than refunds, so another question about it doesn't start at one.
  assert.match(none(world, 'make a monthly membership link'), /\n {2}Get paid .*\n {4}start: .*offers\.ts#createOffer\n/);
});

test('moving a stop beside a partly filled scheduled order leads to the change and its warning, and an entry or a plain order keeps its own record', () => {
  for (const asked of [
    'move my stop while a scheduled order is partly filled',
    'move stop loss scheduled order partly filled',
    'move my protection while a scheduled order is partly filled',
    'what happens to the unfilled rest of a scheduled order when I move my stop',
  ]) {
    assert.equal(reached(asked)[0].name, 'Stop and target', asked);
    const first = none(world, asked).split('    full record:')[0];
    assert.match(first, /decision: .*\/orders\/rules\.ts#judgeProtect \(line \d+\)/, asked);
    assert.match(first, /decision: .*\/orders\/still-trades\.ts#besideStop \(line \d+\)/, asked);
  }
  assert.match(decided('Stop and target').proof, /orders\/still-trades\.test\.ts/);
  for (const [asked, name] of Object.entries({
    'move a stop': 'Stop and target',
    'move an order': 'Open orders',
    'move an order that is partly filled': 'Open orders',
    'cancel the rest of a partly filled entry': 'Open orders',
    'stop entry': 'Stop entry',
    'stop entry partly filled': 'Stop entry',
    'scheduled orders': 'TWAP orders from another app',
    'scheduled order partly filled': 'TWAP orders from another app',
    'what happens to a spread if its stop is removed': 'Spread orders',
    'what does this order do to the rest': 'What an order does to the rest',
  }))
    assert.equal(reached(asked)[0].name, name, asked);
});

test('a payment by name without an answer leads to what asks before it sends again, apart from a transfer to an address', () => {
  for (const asked of [
    'wallet went quiet paying a friend',
    'my wallet stopped responding while sending to a friend',
    'friend payment no answer',
    'payment to a friend by name, no answer from the wallet',
  ]) {
    assert.equal(reached(asked)[0].name, 'Pay a person', asked);
    const first = none(world, asked).split('    full record:')[0];
    for (const name of ['deliver', 'resend', 'itemOfWaiting'])
      assert.match(first, new RegExp(`decision: .*/live/pay/index\\.ts#${name} \\(line \\d+\\)`), asked);
    assert.match(first, /live\/pay\/pay\.test\.ts/, asked);
  }
  assert.doesNotMatch(decided('Pay a person').decisions, /sending\/send\.ts/);
  assert.doesNotMatch(decided('Send to an address').decisions, /live\/pay\//);
  for (const [asked, name] of Object.entries({
    'pay a friend': 'Pay a person',
    'split a bill': 'Pay a person',
    'send to an address': 'Send to an address',
    'my wallet went quiet after I sent usdc to an address': 'Send to an address',
    'paying a shop': 'Pay a shop by QRIS',
  }))
    assert.equal(reached(asked)[0].name, name, asked);
});

test('editing a protective stop during a partial fill leads to the stop, and editing an order, an entry or a spread keeps its own record', () => {
  const near = (asked) => nearest(world, asked)[0].f.name;
  for (const asked of [
    'edit a stop loss during a partial fill',
    'editing a protective stop in a partial fill',
    'can I edit my stop while the order is partly filled',
    'can the stop be edited during a partial fill',
    'I edited my BTC stop loss during a partial fill',
  ]) {
    assert.equal(near(asked), 'Stop and target', asked);
    const first = none(world, asked).split('    full record:')[0];
    assert.match(first, /decision: .*\/orders\/rules\.ts#judgeProtect \(line \d+\)/, asked);
    assert.match(first, /decision: .*\/orders\/still-trades\.ts#besideStop \(line \d+\)/, asked);
    assert.match(first, /proof: .*\/orders\/still-trades\.test\.ts\n/, asked);
  }
  for (const [asked, name] of Object.entries({
    'edit an open order': 'Open orders',
    'edit an order during a partial fill': 'Open orders',
    'edit my order while my stop stands': 'Open orders',
    'edit a stop entry order': 'Stop entry',
    'edit my stop entry during a partial fill': 'Stop entry',
    'edit my trailing stop during a partial fill': 'Trailing stop',
    'edit a spread order during a partial fill': 'Spread orders',
    'edit the stop of a spread': 'Spread orders',
    'protection while a scheduled order': 'Stop and target',
  }))
    assert.equal(near(asked), name, asked);
  for (const [asked, name] of Object.entries({
    'edit a stop': 'Stop and target',
    'edit an order': 'Open orders',
    'edit orders': 'Open orders',
  }))
    assert.equal(find(world, asked)[0]?.name, name, asked);
  for (const asked of ['edit a scheduled order', 'edit my scheduled orders', 'edit a scheduled order that is partly filled'])
    assert.equal(reached(asked)[0].name, 'TWAP orders from another app', asked);
});

test('what a question does to a thing goes before the words around it, and a longer name is a thing of its own', () => {
  const near = (asked) => nearest(world, asked).map(({ f }) => f.name);
  for (const asked of [
    'Move my stop while the rest of the order is filling',
    'what happens to the rest of my order when I move my stop',
    'can I change my stop loss while the remainder of the order is still filling',
    'can the stop be moved while the rest of the order is filling',
    'I moved the stop but the rest of the entry is not filled yet',
    'move my target while the rest of the order is filling',
    'lower my BTC stop while the remainder is filling',
    'change my protection while a TWAP is partly filled',
  ]) {
    assert.equal(near(asked)[0], 'Stop and target', asked);
    const first = none(world, asked).split('    full record:')[0];
    assert.match(first, /decision: .*\/orders\/rules\.ts#judgeProtect \(line \d+\)/, asked);
    assert.match(first, /decision: .*\/orders\/still-trades\.ts#besideStop \(line \d+\)/, asked);
    assert.match(first, /proof: .*\/orders\/still-trades\.test\.ts\n/, asked);
  }
  // What it does to the rest stays in sight as the next choice.
  assert.equal(near('Move my stop while the rest of the order is filling')[1], 'What an order does to the rest');
  for (const [asked, name] of Object.entries({
    'move my stop entry while the rest of the order is filling': 'Stop entry',
    'move my stop to entry while the rest of the order is filling': 'Stop to entry with fees',
    'move my trailing stop while the rest of the order is filling': 'Trailing stop',
    'move my order while my stop stands': 'Open orders',
    'change the order that is partly filled': 'Open orders',
    'change the stop of a spread': 'Spread orders',
    'spread: remove stop loss and cancel the rest': 'Spread orders',
    'what does changing my order do to the rest': 'What an order does to the rest',
    'preview the impact of an order on the rest': 'What an order does to the rest',
    'my wallet closed before it answered': 'Send to an address',
    'pay a friend while an order is filling': 'Pay a person',
  }))
    assert.equal(near(asked)[0], name, asked);
});

test('git leads to the same source as reading every file, and only what could be a lead is read whole', () => {
  const sources = world.files.filter((path) => /^(apps|services|crates|packages)\/.*\.(tsx?|rs|m?js)$/.test(path)).length;
  // Records point elsewhere first in two of these, and no record is near the third.
  for (const [asked, lead] of [
    ['how much is left of my limit today', /What the app reads and does: .*live\/pay\/limit-says\.ts \(/],
    ['did the money arrive at my friend', /Tests: .*sending\/person\.test\.ts \(/],
    ['postgres advisory lock migration', /Services: (services|crates)\/\S+ \(/],
  ]) {
    const opened = new Set(),
      said = none({ ...world, read: (path) => (opened.add(path), world.read(path)) }, asked);
    assert.equal(said, none({ ...world, linesWith: undefined }, asked), asked);
    assert.match(said.split('Possible leads from shared words only')[1] ?? '', lead, asked);
    assert.ok(opened.size < sources / 4, `${asked}: ${opened.size} of ${sources} files read`);
  }
});

test('a long file with every word gives way to a short one that is about two of them', () => {
  const source = {
    'packages/pier/src/all.ts': `harbour tide lantern ${'else '.repeat(4000)}`,
    'packages/pier/src/two.ts': 'harbour tide harbour tide harbour tide',
    ...Object.fromEntries(Array.from({ length: 20 }, (_, n) => [`packages/pier/src/other${n}.ts`, 'lantern '])),
  };
  const said = none({ files: Object.keys(source), read: (path) => source[path], features: [], grep: () => [] }, 'harbour tide lantern');
  assert.match(said, /pier\/src\/two\.ts \(harbour, tide\)/);
  assert.doesNotMatch(said, /all\.ts/);
});

// Catches: a feature that grows while its page in the app goes on telling people what was true before, and nobody hears of it.
test('whoever adds words to a screen hears which page people read about it, unless the page came along', () => {
  const page = `${NEXT}/manual/pages/protected.ts`,
    screen = `${NEXT}/ui/you/kept/protect.tsx`;
  assert.match(pageHint(world, [screen], true), /manual\/pages\/protected\.ts: is a line there untrue now/);
  assert.match(pageHint(world, [`${NEXT}/ui/you/telling.tsx`], true), /manual\/pages\/walk-away\.ts/);
  assert.equal(pageHint(world, [screen, page], true), null);
  assert.equal(pageHint(world, [screen], false), null);
  assert.equal(pageHint(world, [`${NEXT}/ui/you/kept/kept.test.tsx`, 'docs/x.md'], true), null);
});

// Catches: "No record names it" for the piece of a screen that somebody is about to change. Half of all screens stood in no record (2 January).
test('a piece of a screen that no record lists belongs to the feature that draws it, and a part that many share to none', () => {
  const names = (path) => drawnFor(world, `${NEXT}/${path}`).map((f) => f.name);
  assert.deepEqual(names('ui/you/kept/protect.tsx'), ['Protected money']);
  assert.deepEqual(names('ui/rooms/group/edit.tsx'), ['A leader’s trading group']);
  assert.deepEqual(names('ui/columns/kit.tsx'), []);
  assert.deepEqual(drawnFor(world, 'services/svc-trade/src/index.ts'), []);
});
