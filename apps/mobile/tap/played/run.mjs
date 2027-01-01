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
  return said;
};
try {
  await step(`await (${from('together')}).prepare(kit.here.out); print('built');`);
  await step(`globalThis.W = await (${from('together')}).open({ kit, mailed: (...m) => t.mailedCode(...m) });
W.before = { guest: await W.dollars(W.guest.wallet), shop: await W.dollars(W.shop.wallet) }; W.done = []; print('both are signed in');`);
  // A step has nine minutes.
  for (let i = 0; i < 50; i += 10)
    await step(`const F = ${from('fifty')};
const snap = (n) => async (name) => { for (const one of [W.till, W.pay]) await one.snap(kit.here.out + '/' + String(n + 1).padStart(2, '0') + '-' + name + '-' + one.name + '.png'); };
for (let i = ${i}; i < ${i + 10}; i++) { const r = await F.payment(W, i, i < 10 ? snap(i) : undefined); W.done.push(r); print('PAID ' + JSON.stringify(r)); }`);
  const said = await step(`print('TALLY ' + JSON.stringify(await (${from('fifty')}).tally(W, W.done, W.before)));`);
  const sum = JSON.parse(/TALLY (\{.*\})/.exec(said)[1]);
  writeFileSync(path.join(out, 'tally.json'), `${JSON.stringify(sum, null, 2)}\n`);
  const isRight =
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
