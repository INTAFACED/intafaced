import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countOf } from '../count-rule.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden/no-send-without-review';
const TRADE = 'apps/customer/src/features/trade/';
const OLD = JSON.parse(readFileSync(new URL('./legacy-send-without-review-allowlist.json', import.meta.url), 'utf8'));

function lint(files, env = {}) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-send-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'json', ...Object.keys(files)], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return JSON.parse(out).diagnostics ?? [];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const found = (files, env) => countOf(lint(files, env), RULE).files;

const CANCEL = "export const drop = (run, order) => run({ kind: 'cancel_order', symbol: order.symbol, clientOrderKey: order.key }, {});\n";
const STOP = 'export const protect = (venue, body) => venue.createProtection(body);\n';

// Catches: a trading screen whose Close, stop or stop-cancelling key sends on the first press while the desk asks first; both type-check, and only a test of that one screen would see it.
test('a send to the venue from a trading file that opens no review is a finding, and the message names the review to use', { skip }, () => {
  const files = { [`${TRADE}orders/Room.tsx`]: CANCEL, [`${TRADE}positions/Stop.tsx`]: STOP + CANCEL };
  const diagnostics = lint(files);
  assert.deepEqual(countOf(diagnostics, RULE).files, { [`${TRADE}orders/Room.tsx`]: 1, [`${TRADE}positions/Stop.tsx`]: 2 });
  assert.match(diagnostics.find((d) => d.code === 'garden(no-send-without-review)').message, /useSendReview/u);
});

// Catches: a rule that refuses the reviewed screens, the reads, the tests or another feature, so builders learn to silence it.
test('a file that opens the review, a read, a test and another feature are no findings', { skip }, () => {
  assert.deepEqual(
    found({
      [`${TRADE}orders/Asks.tsx`]: `import { useSendReview } from '../venue/use-send-review';\nexport const useDrop = (door) => useSendReview(door);\n${CANCEL}`,
      [`${TRADE}orders/Drops.tsx`]: `import { useOrderDrop } from '../screen/futures/order-drop';\nexport const useDrop = (door) => useOrderDrop(door);\n${CANCEL}`,
      [`${TRADE}orders/reads.ts`]:
        "export const isCancel = (intent) => intent.kind === 'cancel_order';\nexport const row = { kind: 'cancelled' };\nexport const open = (venue, owner) => venue.openOrders(owner);\n",
      [`${TRADE}orders/room.render.test.tsx`]: CANCEL,
      'apps/customer/src/features/charts/Room.tsx': CANCEL,
    }),
    {},
  );
});

// Catches: a listed file that may grow one more unreviewed send, or a change that hides behind the list when it is compared with its base.
test('the listed sends of a file pass, one more does not, and a change is judged on all of them', { skip }, () => {
  const [file, sends] = Object.entries(OLD)[0];
  const text = (n) => Array.from({ length: n }, (_, i) => STOP.replace('protect', `protect${i}`)).join('');
  assert.deepEqual(found({ [file]: text(sends) }), {});
  assert.deepEqual(found({ [file]: text(sends + 1) }), { [file]: 1 });
  assert.deepEqual(found({ [file]: text(sends) }, { GARDEN_TREE: ROOT }), { [file]: sends });
});

// Catches: a listed send that got its review or was deleted while its place stays free for a new one.
test('the list names only what remains', { skip }, () => {
  const texts = Object.fromEntries(Object.keys(OLD).map((file) => [file, readFileSync(join(ROOT, file), 'utf8')]));
  assert.deepEqual(found(texts, { GARDEN_TREE: ROOT }), OLD);
});
