// Bench only: gives the walk's TEST person the three-month play-money account the beta shows (tooling/beta/active-account.mjs), then records every screen.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const run = (print, ...args) =>
  new Promise((done, no) => {
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...run.env } });
    let said = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (said += d));
    child.on('close', (code) => (print(args.slice(0, 3).join(' '), code, said.slice(-700)), code === 0 ? done() : no(Error('failed: ' + args[1]))));
  });
export async function fill({ page, user, kit, print }) {
  let id = null;
  const hear = async (r) => {
    if (id || !/auth\.refresh/.test(r.url())) return;
    const text = await r.text().catch(() => '');
    id = /"userId":"([0-9a-f-]{36})"/.exec(text)?.[1] ?? /"id":"([0-9a-f-]{36})"/.exec(text)?.[1] ?? null;
  };
  page.on('response', hear);
  await page.goto(kit.PUBLIC + '/home');
  await kit.wait(4000);
  page.off('response', hear);
  print('user id', id ? 'known' : 'not seen');
  run.env = { ACTIVE_ACCOUNT_OWNERS: `${user}:${id}` };
  const cache = '/tmp/active-account';
  await run(print, 'tooling/beta/active-account.mjs', 'read', '--cache', cache);
  await run(print, 'tooling/scripts/local-test-stack.mjs', 'stop', 'test-venue');
  await run(print, 'tooling/beta/active-account.mjs', 'fill', '--state', kit.here.state, '--cache', cache);
  await run(print, 'tooling/scripts/local-test-stack.mjs', 'revive', 'test-venue');
  await kit.wait(15_000);
  await page.goto(kit.PUBLIC + '/home');
  await kit.wait(10_000);
  await page.screenshot({ path: `${kit.here.out}/full-home.png` });
  await page.goto(kit.PUBLIC + '/trade/futures');
  await kit.wait(10_000);
  await page.screenshot({ path: `${kit.here.out}/full-desk.png` });
  print((await page.evaluate(() => document.body.innerText)).slice(0, 3000));
}
export async function make({ page, home, kit, print }) {
  const { record, told } = await import('../record.mjs');
  const phone = await home('phone');
  const [laptopVisitor, phoneVisitor] = [await kit.openTester({ size: 'laptop' }), await kit.openTester({ size: 'phone' })];
  const recording = await record({
    pages: { laptop: page, phone: phone.page },
    visitor: { laptop: laptopVisitor.page, phone: phoneVisitor.page },
    origin: kit.PUBLIC,
    wait: kit.wait,
    print,
  });
  let file;
  try {
    file = told(recording);
  } catch (error) {
    print(String(error).slice(0, 200));
    throw error;
  }
  writeFileSync(`${kit.here.out}/recording.txt`, file);
  print(`${Object.keys(recording.answers).length} answers, ${Math.round(file.length / 1000)} kB`);
}
