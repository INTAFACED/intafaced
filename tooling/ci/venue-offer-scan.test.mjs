import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATES } from './gates.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
// The scan is loaded inside each test, so this file loads on the code before the scan existed and fails there by the
// first test's own assertion: no gate in CI compared the screens with the real adapter (#13125).
let loaded = null;
const load = async () => {
  if (!loaded) {
    const m = await import('./venue-offer-scan.mjs');
    loaded = { ...m, repo: m.loadRepo(ROOT) };
  }
  return loaded;
};

test('CI runs the venue offer scan: green on the repo, red on a planted screen that offers a refused kind unchecked', () => {
  const gate = GATES.find((g) => g.id === 'venue-offers');
  assert.ok(gate, 'GATES (tooling/ci/gates.mjs, run by `pnpm gates` on every pull request) has a venue-offers gate');
  const onRepo = spawnSync(process.execPath, [join(ROOT, gate.script)], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(onRepo.status, 0, onRepo.stderr);
  const tree = mkdtempSync(join(tmpdir(), 'venue-offers-'));
  try {
    const put = (path, text) => {
      mkdirSync(dirname(join(tree, path)), { recursive: true });
      writeFileSync(join(tree, path), text);
    };
    put(
      'packages/venue-real/src/not-offered.ts',
      "export const NOT_OFFERED = {\n  place_orders: 'orders signed together are not offered',\n};\n",
    );
    put(
      'apps/customer/src/features/planted/Split.tsx',
      "export const press = (run) => run({ kind: 'place_orders', actionKey: 'k', orders: [] });\n",
    );
    const planted = spawnSync(process.execPath, [join(ROOT, gate.script)], { cwd: tree, encoding: 'utf8' });
    assert.equal(planted.status, 1, planted.stdout);
    assert.match(
      planted.stderr,
      /FAIL {2}apps\/customer\/src\/features\/planted\/Split\.tsx offers place_orders, which packages\/venue-real refuses before signing \("orders signed together are not offered"\), without checking the venue descriptor's ordersPerAction first\. Fix: build place_orders in packages\/venue-real/,
    );
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});
const EXIT_LINES = 'apps/customer/src/features/trade/screen/futures/ExitLines.tsx';
const ACCOUNT_MODE = 'apps/customer/src/features/trade/account/AccountMode.tsx';

/** One adapter refusing `kinds`, with `code` as its sources. */
const adapter = (kinds, code = '') => ({
  name: 'packages/venue-x',
  notOffered: Object.fromEntries(kinds.map((k) => [k, `${k} is not offered`])),
  code,
});
const screen = (file, text) => ({ file, code: loaded.codeOf(text) });

test('the repo: every real adapter is found, and every screen that sends a refused kind checks first or waits on its issue', async () => {
  const { repo, scanOffers, sentKinds } = await load();
  const hl = repo.adapters.find((a) => a.name === 'packages/venue-hyperliquid');
  assert.ok(hl, 'packages/venue-hyperliquid/src/not-offered.ts is read');
  assert.ok(Object.keys(hl.notOffered).length > 0, 'its NOT_OFFERED kinds are read');
  const { failures, checked, notes } = scanOffers(repo);
  assert.deepEqual(failures, []);
  // Every send of a refused kind is accounted for, checked or held, so a scan that finds nothing can't pass. Which kinds
  // are refused moves as the adapter is built, so this counts the sends rather than naming one screen.
  const refused = new Set(Object.keys(hl.notOffered));
  const sends = repo.screens.flatMap((s) => [...sentKinds(s.code, refused)].map((k) => `${s.file}: ${k}`));
  assert.ok(sends.length > 0, 'the screens send kinds the adapter refuses today');
  const held = notes.filter((n) => n.endsWith('(IN_FLIGHT).'));
  assert.equal(checked.length + held.length, sends.length, [...checked, ...held].join('\n'));
});

test("today's main without the in-flight lines fails on each open case, naming the screen, the kind and the fix", async () => {
  const { repo, IN_FLIGHT, scanOffers } = await load();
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

test('the past mistake: a stop or target moved by a move_trigger without the venue saying it moves triggers in place fails', async () => {
  const { repo, scanOffers } = await load();
  // The dragged line and the exit order's Edit move through our door (`moveTrigger`, svc-trade protections.ts `move`),
  // which reads movesTriggersInPlace itself and, where the venue moves none in place, places anew and cancels the old
  // (protections.test.ts "#13878"; J-derivatives-32 #3 and #4 on such a venue): no screen sends a move_trigger.
  assert.equal(scanOffers(repo).failures.filter((f) => / offers move_trigger,/.test(f)).length, 0);
  // A screen that signed a move_trigger itself, unchecked, is the mistake the beta showed: it fails.
  const planted = screen(
    EXIT_LINES,
    "export const drop = (run, id, to) => run({ kind: 'move_trigger', symbol: 'BTC-PERP', venueClientOrderId: id, triggerPrice: to, price: to });\n",
  );
  const { failures } = scanOffers({ ...repo, screens: repo.screens.map((s) => (s.file === EXIT_LINES ? planted : s)) });
  assert.equal(failures.length, 1, failures.join('\n'));
  assert.match(
    failures[0],
    /^apps\/customer\/src\/features\/trade\/screen\/futures\/ExitLines\.tsx offers move_trigger, which packages\/venue-hyperliquid refuses/,
  );
  assert.match(failures[0], /without checking the venue descriptor's movesTriggersInPlace first/);
});

test('a planted new control sending a refused kind turns the scan red, for each kind a real adapter refuses', async () => {
  const { repo, OFFER_GATES, scanOffers } = await load();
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

test('the same control passes once it checks the descriptor, directly or through a prop its caller sets from it', async () => {
  const { scanOffers } = await load();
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

test("a gate holds only while the adapter doesn't contradict it", async () => {
  const { scanOffers } = await load();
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

test('a kind an adapter refuses with no gate named fails, and a type member is not a send', async () => {
  const { scanOffers, sentKinds } = await load();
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

test('the in-flight lines: only the issues being built now, and a line whose kind is built is printed for removal', async () => {
  const { IN_FLIGHT, scanOffers } = await load();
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

test("notOfferedOf reads an adapter's NOT_OFFERED kinds and reasons, comments left out", async () => {
  const { notOfferedOf } = await load();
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
