// All of it, on one of GitHub's machines: both apps built, two phones started, and fifty payments.
//   node apps/mobile/tap/played/run.mjs <pushed branch> <folder for pictures, apps and the list>
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [branch, folder] = process.argv.slice(2);
if (!branch || !folder) throw new Error('run.mjs <pushed branch> <folder>');
const out = path.resolve(folder);
mkdirSync(out, { recursive: true });
const walk = (args, input = '') =>
  new Promise((yes, no) => {
    const child = spawn(process.execPath, ['tooling/walk/walk.mjs', ...args], { stdio: ['pipe', 'pipe', 'inherit'] });
    let said = '';
    child.stdout.on('data', (part) => (said += part));
    child.on('close', (code) => (code ? no(new Error(`walk ${args[0]}: ${said.slice(-1500)}`)) : yes(said)));
    child.stdin.end(input);
  });
const from = (file) => `await import(process.cwd() + '/apps/mobile/tap/played/${file}.mjs')`;
const tester = /tester (g\d+)/.exec(await walk(['start', out, '--branch', branch]))[1];
const step = async (code) => {
  const said = await walk(['do', tester], code);
  process.stdout.write(said);
  if (/^ERROR /m.test(said)) {
    const adb = `(await import('node:child_process')).execFileSync(process.env.ANDROID_HOME + '/platform-tools/adb', ['devices'], { encoding: 'utf8' })`;
    process.stdout.write(
      await walk(
        ['do', tester],
        `print(${adb}); for (const one of [W.till, W.pay]) await one.snap(kit.here.out + '/stopped-' + one.name + '.png'); print(await W.counter.text());`,
      ),
    );
    throw new Error('a step stopped, see above');
  }
  return said;
};
try {
  await step(`await (${from('together')}).prepare(kit.here.out); print('built');`);
  await step(`globalThis.W = await (${from('together')}).open({ kit, mailed: (...m) => t.mailedCode(...m) });
W.before = { guest: await W.dollars(W.guest.wallet), shop: await W.dollars(W.shop.wallet) }; W.done = []; print('both are signed in');`);
  // A step has nine minutes.
  for (let paid = 0; paid < 50;) {
    const said = await step(`const F = ${from('fifty')};
const snap = (n) => async (name) => { for (const one of [W.till, W.pay]) await one.snap(kit.here.out + '/' + String(n + 1).padStart(2, '0') + '-' + name + '-' + one.name + '.png'); };
const end = Date.now() + 6 * 60_000;
for (let i = W.done.length; i < 50 && Date.now() < end; i++) { const r = await F.payment(W, i, i < 10 ? snap(i) : undefined); W.done.push(r); print('PAID ' + JSON.stringify(r)); }`);
    const now = said.match(/PAID /g)?.length ?? 0;
    if (!now) throw new Error('no payment in six minutes');
    paid += now;
  }
  const said = await step(`print('TALLY ' + JSON.stringify(await (${from('fifty')}).tally(W, W.done, W.before)));`);
  const kept = await step(
    `print('FILE ' + (await (${from('fifty')}).receiptFile(W))); await W.till.snap(kit.here.out + '/receipt-till.png');`,
  );
  const elsewhere = await step(
    `print('ELSEWHERE ' + (await (${from('fifty')}).refundElsewhere(W))); await W.till.snap(kit.here.out + '/refund-till.png');`,
  );
  const refused = await step(`print('SWAPPED ' + (await (${from('fifty')}).swapped(W)));`);
  const sum = JSON.parse(/TALLY (\{.*\})/.exec(said)[1]);
  writeFileSync(path.join(out, 'tally.json'), `${JSON.stringify(sum, null, 2)}\n`);
  const isRight =
    refused.includes('SWAPPED true') &&
    kept.includes('FILE receipt-') &&
    elsewhere.includes('ELSEWHERE true') &&
    sum.payments === 50 &&
    sum.receipts === 50 &&
    sum.moved === 50 &&
    sum.allToTheShop &&
    sum.eachAmountOnce &&
    sum.sum === sum.customerPaid &&
    sum.sum === sum.shopGot;
  console.log(isRight ? 'Fifty payments, each once.' : 'NOT RIGHT, see tally.json');
  if (!isRight) process.exitCode = 1;
} finally {
  await walk(['stop', tester]).catch(() => {});
}
