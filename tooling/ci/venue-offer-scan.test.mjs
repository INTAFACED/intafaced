import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GATES } from './gates.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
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
  const refused = new Set(Object.keys(hl.notOffered));
  // The app may send no refused kind at all. That the scan reads its files shows in the orders it does send.
  const orders = repo.screens.filter((s) => sentKinds(s.code, new Set(['place_order', 'cancel_order'])).size > 0);
  assert.ok(
    orders.some((s) => s.file.startsWith('apps/customer/src/next/')),
    'the scan sees the orders the app sends',
  );
  const sends = repo.screens.flatMap((s) => [...sentKinds(s.code, refused)].map((k) => `${s.file}: ${k}`));
  const held = notes.filter((n) => n.endsWith('(IN_FLIGHT).'));
  assert.equal(checked.length + held.length, sends.length, [...checked, ...held].join('\n'));
});

test('an in-flight line holds one screen and one kind, only while its issue is being built', async () => {
  const { repo, IN_FLIGHT, IN_FLIGHT_ISSUES, scanOffers } = await load();
  assert.deepEqual(scanOffers({ ...repo, inFlight: [] }).failures, [], 'no screen of the repo needs one today');
  assert.deepEqual(IN_FLIGHT, []);
  const [kind, other] = Object.keys(repo.adapters.find((a) => a.name === 'packages/venue-hyperliquid').notOffered);
  const file = 'apps/customer/src/features/planted/InFlight.tsx';
  const sends = (...kinds) => ({
    ...repo,
    screens: [screen(file, kinds.map((k) => `await run({ kind: '${k}', changeKey: 'k' });`).join('\n'))],
  });
  const line = { file, kind, issue: IN_FLIGHT_ISSUES[0] };
  const held = scanOffers({ ...sends(kind), inFlight: [line] });
  assert.deepEqual(held.failures, []);
  assert.deepEqual(held.notes, [`${file}: ${kind} waits on #${line.issue} (IN_FLIGHT).`]);
  assert.equal(scanOffers({ ...sends(kind), inFlight: [] }).failures.length, 1, 'the line gone');
  assert.equal(scanOffers({ ...sends(kind, other), inFlight: [line] }).failures.length, 1, 'another kind in the same file');
  assert.equal(scanOffers({ ...sends(kind), inFlight: [{ ...line, file: 'apps/customer/src/x.tsx' }] }).failures.length, 1, 'another file');
  assert.match(scanOffers({ ...sends(kind), inFlight: [{ ...line, issue: 1 }] }).failures[0], /is not an issue being built now/);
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
