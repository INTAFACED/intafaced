// World: none
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import { makeContext } from '../../../../tooling/scripts/local-test-gates.mjs';
import { shops } from '../../../../tooling/alarm/facts.mjs';
import { ADMIN } from './admin.mjs';
import { verify } from './desk.mjs';
import { test, expect } from './journey.mjs';
import { ROOT, STACK_PORTS, api, signUpInBrowser } from './stack.mjs';
import { staffSignIn } from './staff.mjs';

// A shop is really paid twice at the pretend partner. A founder taps on the alarm, signs in on the phone and has it settled there.
test('a shop alarm is settled on a phone, from the tap on', async ({ page, browser }, info) => {
  test.setTimeout(420_000);
  const ctx = await makeContext({ log: () => undefined });
  const { default: postgres } = createRequire(path.join(ROOT, 'services/svc-ledger/package.json'))('postgres');
  const port = ctx.marker.ports.postgres ?? STACK_PORTS.postgres;
  const sql = postgres(`postgres://svc_bank:${encodeURIComponent(ctx.secrets.pgService)}@127.0.0.1:${port}/intafaced_local_test`, {
    max: 1,
    onnotice: () => {},
  });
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
  const bank = path.join(ctx.paths.stateDir, 'data', 'test-transfer-bank.sqlite');
  const calls = (...what) => execFileSync(process.execPath, [path.join(ROOT, 'packages/pretend-rails/src/rehearsal.mjs'), bank, ...what]);
  const order = async (id) => (await call('get', 'bankPay.orders')).find((one) => one.id === id);
  const pays = async (minor) => {
    const { preview: _, ...price } = await call('get', 'bankPay.quote', { payee: shop.payee, minor, shopCode: code });
    const id = randomUUID();
    await me.post('/api/bank/trpc/bankPay.schedule', {
      ...price,
      id,
      source: 'new',
      cadence: 'once',
      times: '1',
      firstMs: 'now',
      shopCode: code,
    });
    return id;
  };
  const fair = await pays('60000');
  await expect.poll(async () => (await order(fair))?.stage, { timeout: 30_000 }).toBe('arrived');

  // The next one reaches the shop and its answer is lost; the partner stays silent until the customer has paid another way.
  calls('lose', 'submit', '1');
  const twice = await pays('50000');
  calls('silent', '300');
  await expect.poll(async () => (await order(twice))?.inDoubt, { timeout: 200_000, intervals: [1_000] }).toBe(true);
  await me.post('/api/bank/trpc/bankPay.shopElsewhere', { id: twice });
  calls('over');
  await expect.poll(async () => (await order(twice))?.backCents, { timeout: 60_000 }).toBeTruthy();

  // The page of an alarm, as the phone alarm itself names it.
  const pageOf = async (kind) => {
    const one = (await shops(sql, Date.now(), 'https://console.example')).find((each) => each.id === kind);
    expect(one, `no alarm ${kind} is open`).toBeTruthy();
    console.log('the notification says:', one.title, '|', one.cause, '|', one.step);
    expect(`${one.title} ${one.cause} ${one.step}`).not.toMatch(new RegExp(`${shop.name}|Rp|\\$`));
    return one.page.replace('https://console.example', ADMIN);
  };
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const screen = await phone.newPage();
  const wanted = await pageOf('shop-paid-twice');
  // Signed out: the tap leads to the sign-in, and that leads back to the alarm.
  const tapped = new Proxy(screen, {
    get(target, key) {
      if (key === 'goto') return (to, ...more) => target.goto(to === `${ADMIN}/login` ? wanted : to, ...more);
      const value = target[key];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const staff = await staffSignIn(tapped, browser, 'finance');
  await expect(screen).toHaveURL(wanted);

  const settle = async (name, amounts) => {
    const list = screen.getByTestId('shop-alarm-page');
    const fits = async (button) => {
      const box = await button.boundingBox();
      const wide = await screen.evaluate(() => document.documentElement.scrollWidth);
      const inside = await list.locator('.dk-table-wrap').evaluate((e) => e.scrollWidth - e.clientWidth);
      console.log(name, 'page width', wide, 'table wider than its box by', inside, 'button', JSON.stringify(box));
      expect(wide).toBeLessThanOrEqual(390);
      expect(inside).toBeLessThanOrEqual(0);
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    };
    const shot = async (n) => {
      await screen.screenshot({ path: info.outputPath(`${name}-${n}.png`) });
      await screen.screenshot({ path: info.outputPath(`${name}-${n}-whole.png`), fullPage: true });
    };
    const settled = list.getByRole('button', { name: 'Settled', exact: true });
    await expect(list).toContainText(`The payment of ${amounts} to ${shop.name} on `);
    await expect(settled).toBeDisabled();
    await fits(settled);
    const first = await settled.boundingBox();
    expect(first.y + first.height, 'Settled is on the first screen').toBeLessThanOrEqual(844);
    await shot('1-open');
    await list.getByLabel(/^How it was sorted out/).fill('Agreed by phone, I have it in writing.');
    await settled.click();
    await expect(list.getByRole('button', { name: 'Not settled after all' })).toBeVisible({ timeout: 30_000 });
    await expect(list.getByTestId('row-detail')).toContainText(/stafffinance[0-9a-f]+/);
    await expect(list.getByTestId('row-detail')).toContainText(staff.userId);
    await shot('2-settled');
    await list.getByLabel(/^Why it isn’t sorted out/).fill('It was about another payment.');
    await list.getByRole('button', { name: 'Not settled after all' }).click();
    // The page stays on the alarm that rings now.
    await expect(settled).toBeVisible({ timeout: 30_000 });
    await expect(list.getByTestId('row-detail')).toContainText('It was about another payment.');
    await fits(settled);
    await shot('3-rings-again');
  };
  await settle('paid-twice', 'Rp 50,000 ($2.70)');

  // The partner that lacks its dollars. The payment is real; that its dollars went back is written in by hand, in the bank's own words.
  await sql`INSERT INTO bank.shop_alarms (kind, ref, says, at_ms) VALUES ('partner_unpaid', ${fair},
    ${`Payment ${fair} was made, and its dollars had gone back to the customer by then. The partner that made it hasn’t got them.`}, ${Date.now()})`;
  await screen.goto(await pageOf('shop-partner-unpaid'));
  await settle('partner-unpaid', 'Rp 60,000 ($3.24)');

  const desk = await phone.newPage();
  await desk.setViewportSize({ width: 1710, height: 980 });
  await desk.goto(`${ADMIN}/bank-ops`);
  const all = desk.getByTestId('read-bank.shop-alarms');
  await all.getByRole('button', { name: 'Open' }).first().click();
  await all.scrollIntoViewIfNeeded();
  await desk.screenshot({ path: info.outputPath('desktop.png') });
  await phone.close();
  await sql.end();
});
