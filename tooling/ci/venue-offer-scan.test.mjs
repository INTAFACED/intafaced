import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { IN_FLIGHT, OFFER_GATES, codeOf, loadRepo, notOfferedOf, scanOffers, sentKinds } from './venue-offer-scan.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const repo = loadRepo(ROOT);
const EXIT_LINES = 'apps/customer/src/screens/trade/futures/ExitLines.tsx';
const ACCOUNT_MODE = 'apps/customer/src/features/trade/account/AccountMode.tsx';

/** One adapter refusing `kinds`, with `code` as its sources. */
const adapter = (kinds, code = '') => ({
  name: 'packages/venue-x',
  notOffered: Object.fromEntries(kinds.map((k) => [k, `${k} is not offered`])),
  code,
});
const screen = (file, text) => ({ file, code: codeOf(text) });

test('the repo: every real adapter is found, and every screen that sends a refused kind checks first or waits on its issue', () => {
  const hl = repo.adapters.find((a) => a.name === 'packages/venue-hyperliquid');
  assert.ok(hl, 'packages/venue-hyperliquid/src/not-offered.ts is read');
  assert.ok(Object.keys(hl.notOffered).length > 0, 'its NOT_OFFERED kinds are read');
  const { failures, checked } = scanOffers(repo);
  assert.deepEqual(failures, []);
  // The screens built right are counted, so a scan that finds nothing can't pass: the dead-man switch reads the descriptor.
  assert.ok(
    checked.some((c) => c.startsWith('apps/customer/src/screens/trade/desk/VenueDeadMan.tsx: schedule_cancel')),
    checked.join('\n'),
  );
});

test("today's main without the in-flight lines fails on each open case, naming the screen, the kind and the fix", () => {
  const { failures } = scanOffers({ ...repo, inFlight: [] });
  // Once an in-flight kind is built, its line holds nothing back: then this counts only the lines still open.
  const open = IN_FLIGHT.filter((l) => repo.adapters.some((a) => Object.hasOwn(a.notOffered, l.kind)));
  assert.equal(failures.length, open.length, failures.join('\n'));
  const accountMode = failures.find((f) => f.startsWith(`${ACCOUNT_MODE} offers set_account_mode`));
  if (open.some((l) => l.kind === 'set_account_mode')) {
    assert.ok(accountMode, failures.join('\n'));
    assert.match(accountMode, /packages\/venue-hyperliquid answers the accountMode read/);
    assert.match(accountMode, /Fix: build set_account_mode in packages\/venue-hyperliquid \(move it into BuiltIntentKind\), or check/);
  }
});

test('the past mistake: a stop or target line that drags without the venue saying it moves triggers in place fails', () => {
  const real = repo.screens.find((s) => s.file === EXIT_LINES);
  assert.ok(real, `${EXIT_LINES} is read`);
  const before = scanOffers(repo);
  assert.ok(
    before.checked.some((c) => c.startsWith(`${EXIT_LINES}: move_trigger`)),
    before.checked.join('\n'),
  );
  // The line as it was before it took the venue's answer: the same door call, no `movesInPlace`.
  const planted = { file: EXIT_LINES, code: real.code.replace(/\bmovesInPlace\b/g, 'dragging') };
  const { failures } = scanOffers({ ...repo, screens: repo.screens.map((s) => (s.file === EXIT_LINES ? planted : s)) });
  assert.equal(failures.length, 1, failures.join('\n'));
  assert.match(
    failures[0],
    /^apps\/customer\/src\/screens\/trade\/futures\/ExitLines\.tsx offers move_trigger, which packages\/venue-hyperliquid refuses/,
  );
  assert.match(failures[0], /without checking the venue descriptor's movesTriggersInPlace first/);
});

test('a planted new control sending a refused kind turns the scan red, for each kind a real adapter refuses', () => {
  const file = 'apps/customer/src/features/planted/NewControl.tsx';
  for (const kind of repo.adapters.flatMap((a) => Object.keys(a.notOffered))) {
    const by = OFFER_GATES[kind].sentBy;
    const text = by
      ? `export async function press(venue) { await venue.${by}({ symbol: 'BTC-PERP' }); }`
      : `export async function press(run) { await run({ kind: '${kind}', changeKey: 'k' }); }`;
    const { failures } = scanOffers({ ...repo, screens: [...repo.screens, screen(file, text)] });
    assert.equal(failures.length, 1, `${kind}: ${failures.join('\n')}`);
    assert.ok(failures[0].startsWith(`${file} offers ${kind}, which packages/venue-hyperliquid refuses before signing`), failures[0]);
    assert.match(
      failures[0],
      /Fix: build .* \(move it into BuiltIntentKind\), or check .* before offering the control and say "not offered"/,
    );
  }
});

test('the same control passes once it checks the descriptor, directly or through a prop its caller sets from it', () => {
  const kinds = ['place_orders'];
  const send = "await run({ kind: 'place_orders', actionKey: k, orders });";
  const direct = screen('a/Ticket.tsx', `const most = status.ordersPerAction ?? 1; ${send}`);
  assert.deepEqual(scanOffers({ adapters: [adapter(kinds)], screens: [direct], inFlight: [] }).failures, []);
  const child = screen('a/Reverse.tsx', `type P = { together: boolean };\n${send}`);
  const parent = screen('a/Blotter.tsx', '<Reverse together={ordersPerAction >= 2} />');
  assert.deepEqual(scanOffers({ adapters: [adapter(kinds)], screens: [child, parent], inFlight: [] }).failures, []);
  // The prop alone, with no caller setting it from the descriptor, checks nothing.
  assert.equal(scanOffers({ adapters: [adapter(kinds)], screens: [child], inFlight: [] }).failures.length, 1);
  // A name in a comment checks nothing either.
  const commented = screen('a/Ticket.tsx', `// status.ordersPerAction\n/* ordersPerAction */ ${send}`);
  assert.equal(scanOffers({ adapters: [adapter(kinds)], screens: [commented], inFlight: [] }).failures.length, 1);
});

test("a gate holds only while the adapter doesn't contradict it", () => {
  const field = screen('a/DeadMan.tsx', "if (status.scheduledCancel) await ask({ kind: 'schedule_cancel', timeoutSec, time: null });");
  const declares = adapter(['schedule_cancel'], 'const venue = { id: "x", scheduledCancel: { minLeadMs: 5000 } };');
  const [a] = scanOffers({ adapters: [declares], screens: [field], inFlight: [] }).failures;
  assert.match(a, /packages\/venue-x declares scheduledCancel while it refuses schedule_cancel/);
  const read = screen('a/Vaults.tsx', "const list = api.vaults(signal); await run({ kind: 'vault_transfer', vault, moveKey });");
  assert.deepEqual(scanOffers({ adapters: [adapter(['vault_transfer'])], screens: [read], inFlight: [] }).failures, []);
  const answers = adapter(['vault_transfer'], 'class V {\n  async vaults() { return []; }\n}');
  const [b] = scanOffers({ adapters: [answers], screens: [read], inFlight: [] }).failures;
  assert.match(b, /packages\/venue-x answers the vaults read, so it doesn't stop the control/);
  assert.match(b, /or check a venue descriptor field that says whether it offers vault_transfer/);
});

test('a kind an adapter refuses with no gate named fails, and a type member is not a send', () => {
  const [f] = scanOffers({ adapters: [adapter(['teleport_funds'])], screens: [], inFlight: [] }).failures;
  assert.match(f, /refuses the intent kind teleport_funds, and OFFER_GATES .* names no gate for it/);
  const kinds = new Set(['place_orders', 'schedule_cancel']);
  assert.deepEqual(
    [...sentKinds("type I = | { kind: 'place_orders'; orders: O[] } | { kind: 'schedule_cancel'; time: null };", kinds)],
    [],
  );
  assert.deepEqual(
    [...sentKinds('run({ kind: \'place_orders\', orders }); run({kind: "schedule_cancel"})', kinds)],
    ['place_orders', 'schedule_cancel'],
  );
});

test('the in-flight lines: only the issues being built now, and a line whose kind is built is printed for removal', () => {
  const s = screen('a/Mode.tsx', "await run({ kind: 'set_account_mode', mode, changeKey });");
  const held = { file: 'a/Mode.tsx', kind: 'set_account_mode', issue: 13104 };
  const waits = scanOffers({ adapters: [adapter(['set_account_mode'])], screens: [s], inFlight: [held] });
  assert.deepEqual(waits.failures, []);
  assert.deepEqual(waits.notes, ['a/Mode.tsx: set_account_mode waits on #13104 (IN_FLIGHT).']);
  const other = scanOffers({ adapters: [adapter(['set_account_mode'])], screens: [s], inFlight: [{ ...held, issue: 99 }] });
  assert.equal(other.failures.length, 2, other.failures.join('\n'));
  assert.match(other.failures[0], /IN_FLIGHT lets a\/Mode\.tsx send set_account_mode for #99, which is not an issue being built now/);
  const built = scanOffers({ adapters: [adapter(['place_orders'])], screens: [s], inFlight: [held] });
  assert.deepEqual(built.notes, ['IN_FLIGHT: set_account_mode is built now (#13104): remove its line for a/Mode.tsx.']);
  for (const line of IN_FLIGHT) assert.ok([13102, 13103, 13104, 13105].includes(line.issue), `${line.file}: #${line.issue}`);
});

test("notOfferedOf reads an adapter's NOT_OFFERED kinds and reasons, comments left out", () => {
  const text = [
    'export const NOT_OFFERED: Readonly<Record<K, string>> = {',
    '  // place_orders: commented out',
    "  schedule_cancel: 'a scheduled cancel is not offered',",
    '  move_trigger:',
    "    'moving a stop in place is not offered: no builder fee',",
    '  set_position_mode: "one net position: it\'s not offered",',
    '};',
  ].join('\n');
  assert.deepEqual(notOfferedOf(text), {
    schedule_cancel: 'a scheduled cancel is not offered',
    move_trigger: 'moving a stop in place is not offered: no builder fee',
    set_position_mode: "one net position: it's not offered",
  });
  assert.equal(notOfferedOf('export const OTHER = {};'), null);
});
