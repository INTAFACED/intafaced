// World: none
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { makeContext } from '../../../../tooling/scripts/local-test-gates.mjs';
import { shops } from '../../../../tooling/alarm/facts.mjs';
import { tick } from '../../../../tooling/alarm/bell.mjs';
import { ADMIN } from './admin.mjs';
import { verify } from './desk.mjs';
import { test, expect } from './journey.mjs';
import { ROOT, STACK_PORTS, api, signUpInBrowser } from './stack.mjs';
import { staffSignIn } from './staff.mjs';

// A shop is really paid twice at the pretend partner. Somebody of the staff finds it in the console, settles it, and takes it back.
test('a staff member settles a shop alarm and the phones stop', async ({ page, browser }, info) => {
  test.setTimeout(420_000);
  const ctx = await makeContext({ log: () => undefined });
  const { default: postgres } = createRequire(path.join(ROOT, 'services/svc-ledger/package.json'))('postgres');
  const port = ctx.marker.ports.postgres ?? STACK_PORTS.postgres;
  const sql = postgres(`postgres://svc_bank:${encodeURIComponent(ctx.secrets.pgService)}@127.0.0.1:${port}/intafaced_local_test`, {
    max: 1,
    onnotice: () => {},
  });
  // What the founders' alarm itself reads and rings, by its own code. Its clock is moved so that no minute is waited for.
  let book = {};
  let clock = Date.now();
  const phones = async () => {
    const heard = [];
    for (let i = 0; i < 3; i += 1) {
      clock += 61_000;
      const step = tick(
        book,
        (await shops(sql, clock)).filter((one) => one.id === 'shop-paid-twice'),
        clock,
        false,
      );
      book = step.book;
      heard.push(...step.rings.map((one) => `${one.kind}: ${one.title}`));
    }
    return heard;
  };

  const handle = 'al' + randomBytes(7).toString('hex');
  const who = {
    handle,
    email: `${handle}@local-test.invalid`,
    password: `TEST-${randomBytes(12).toString('hex')}-9a`,
  };
  await signUpInBrowser(page, who);
  await verify(page, who);
  const me = await api(who);
  const call = async (method, name, input) => {
    const at = `/api/bank/trpc/${name}`;
    const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
    const res = method === 'get' ? await me.get(at + query) : await me.post(at, input);
    expect(res.status, `${name}: ${JSON.stringify(res.body).slice(0, 400)}`).toBe(200);
    return res.body.result.data;
  };
  await call('post', 'testPartner.set', { custody: 'off' });
  await call('post', 'testPartner.fund', {
    fundId: `start-${handle}`,
    assetId: 'USDC',
    amount: '40',
  });
  const code = (await call('get', 'bankPay.shopCodes')).find((one) => one.minor === null)?.code;
  const { shop } = await call('post', 'bankPay.shop', { code });
  const { preview: _, ...price } = await call('get', 'bankPay.quote', {
    payee: shop.payee,
    minor: '50000',
    shopCode: code,
  });
  const bank = path.join(ctx.paths.stateDir, 'data', 'test-transfer-bank.sqlite');
  const calls = (...what) => execFileSync(process.execPath, [path.join(ROOT, 'packages/pretend-rails/src/rehearsal.mjs'), bank, ...what]);
  calls('lose', 'submit', '1');
  const id = randomUUID();
  const bill = {
    ...price,
    id,
    source: 'new',
    cadence: 'once',
    times: '1',
    firstMs: 'now',
    shopCode: code,
  };
  const went = await me.post('/api/bank/trpc/bankPay.schedule', bill);
  console.log(`the payment: ${went.status} ${went.body?.result?.data?.stage ?? JSON.stringify(went.body).slice(0, 200)}`);
  // The shop has its rupiah, and the partner says nothing until the customer has given up and paid another way.
  calls('silent', '27');
  // The customer's own list says it is in doubt: only then does the app offer that they paid another way.
  await expect
    .poll(async () => (await call('get', 'bankPay.orders')).find((one) => one.id === id)?.inDoubt, { timeout: 26_000, intervals: [500] })
    .toBe(true);
  const gaveUp = await me.post('/api/bank/trpc/bankPay.shopElsewhere', { id });
  console.log(`paid another way: ${gaveUp.status} ${gaveUp.body?.result?.data?.stage ?? JSON.stringify(gaveUp.body).slice(0, 200)}`);
  // The partner speaks again: the payment had reached the shop, and the customer has their dollars back.
  await expect
    .poll(
      async () => {
        const one = (await call('get', 'bankPay.orders')).find((order) => order.id === id);
        return [one?.stage, one?.elsewhere, one?.backCents];
      },
      { timeout: 60_000 },
    )
    .toEqual(['arrived', true, expect.any(String)]);
  const rang = await phones();
  console.log('before:', rang);
  expect(rang.filter((one) => one.startsWith('alarm'))).toHaveLength(1);

  const context = await browser.newContext({
    viewport: { width: 1710, height: 980 },
  });
  const desk = await context.newPage();
  const staff = await staffSignIn(desk, browser, 'finance');
  const open = async () => {
    await desk.goto(`${ADMIN}/bank-ops`, { waitUntil: 'load' });
    const list = desk.getByTestId('read-bank.shop-alarms');
    await expect(list).toBeVisible();
    return list;
  };
  const picture = async (list, name) => {
    await list.scrollIntoViewIfNeeded();
    await desk.screenshot({ path: info.outputPath(`${name}.png`) });
    await list.screenshot({ path: info.outputPath(`${name}-list.png`) });
  };
  // What the staff reads of the shops' money, line by line.
  const books = async () => {
    await open();
    const rows = desk.getByTestId('read-bank.shop-money').getByRole('row');
    await expect(rows.nth(1)).toBeVisible();
    return (await rows.allInnerTexts()).join('\n');
  };
  const rowOf = (list) => list.getByRole('row').filter({ hasText: id }).first();
  const before = await books();
  console.log('the books:', before);
  let list = await open();
  await rowOf(list).getByRole('button', { name: 'Open' }).click();
  const settled = list.getByRole('button', { name: 'Settled', exact: true });
  await expect(settled).toBeDisabled();
  await picture(list, '1-the-alarm');
  await list.getByLabel(/^How it was sorted out/).fill('The shop gave the rupiah back in cash.');
  await picture(list, '2-the-reason');
  await settled.click();
  await expect(list.getByRole('button', { name: 'Not settled after all' })).toBeVisible({ timeout: 30_000 });
  await expect(list.getByTestId('row-detail')).toContainText(staff.userId);
  await picture(list, '3-settled');

  const over = await phones();
  console.log('settled:', over);
  expect(over).toEqual(['over: 1 shop payment was made twice']);
  // The bank looks at the payment again meanwhile.
  for (let i = 0; i < 3; i += 1) await call('post', 'bankPay.shopElsewhere', { id });
  expect(await phones()).toEqual([]);
  expect(await books()).toBe(before);

  list = await open();
  await rowOf(list).getByRole('button', { name: 'Open' }).click();
  await list.getByLabel(/^Why it isn’t sorted out/).fill('The cash never came.');
  await list.getByRole('button', { name: 'Not settled after all' }).click();
  await expect(rowOf(list)).toContainText('—', { timeout: 30_000 });
  await picture(list, '4-not-settled-after-all');
  const again = await phones();
  console.log('taken back:', again);
  expect(again).toEqual(['alarm: 1 shop payment was made twice']);
  await context.close();
  await sql.end();
});
