// The whole conversation between the two phones, as steps of a walk. All of it: node apps/mobile/tap/played/run.mjs <pushed branch> <folder>
import { execFile, spawn } from 'node:child_process';
import { copyFileSync, existsSync, openSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { newPerson, signInOn } from './people.mjs';
import { door, HOST, ORIGIN, Page, phone, until } from './phones.mjs';

const DOLLAR = '0x000000000000000000000000000000000000d011';
const TAP = path.resolve('apps/mobile/tap');
const bash = (script) => promisify(execFile)('bash', ['-eu', '-c', script], { maxBuffer: 1 << 28 });
const apk = (app) => path.join(TAP, app, `build/outputs/apk/release/${app}-release.apk`);
const played = (app) => path.join(TAP, app, `build/outputs/apk/androidTest/release/${app}-release-androidTest.apk`);

/** Android's own image, and both apps as the files that somebody installs. Their key is made here and goes when this machine goes. */
export async function prepare(out) {
  const image = `yes | $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager --install emulator 'system-images;android-35;google_apis;x86_64' > /dev/null`;
  const build = `cd '${TAP}'; export TAP_KEYS=$(mktemp -d); openssl rand -hex 16 > $TAP_KEYS/word
    $JAVA_HOME/bin/keytool -genkeypair -alias tap -keyalg EC -groupname secp256r1 -validity 3650 -dname 'CN=INTAFACED tap' -storetype PKCS12 -keystore $TAP_KEYS/tap.p12 -storepass:file $TAP_KEYS/word
    gradle --no-daemon :talk:test :till:assembleRelease :pay:assembleRelease :till:assembleReleaseAndroidTest :pay:assembleReleaseAndroidTest`;
  const java = 'export JAVA_HOME=$JAVA_HOME_17_X64;';
  await bash('sudo chmod 666 /dev/kvm');
  await Promise.all([bash(`${java} ${image}`), existsSync(played('pay')) ? null : bash(`${java} ${build}`)]);
  copyFileSync(apk('till'), path.join(out, 'INTAFACED-Till.apk'));
  copyFileSync(apk('pay'), path.join(out, 'INTAFACED-Pay.apk'));
}

/** Both phones with their apps, a shop that is signed in at its till, and a customer who is signed in in their browser and has $500. */
export async function open({ kit, mailed }) {
  const { STACK_PORTS, CHAIN_PORTS } = await import(path.resolve('tooling/scripts/local-test-facts.mjs'));
  const app = `http://localhost:${STACK_PORTS.customer}`;
  const mine = await door(STACK_PORTS.customer);
  const lead = { lead: mine.port, spki: mine.spki };
  const last = new Map();
  const code = async (email, purpose, before) => {
    const came = await mailed(email, purpose, before);
    last.set(`${email} ${purpose}`, came);
    return came;
  };
  code.newest = (email, purpose) => last.get(`${email} ${purpose}`) ?? null;
  const shop = await newPerson(kit.freshTester(), { ...lead, code });
  const guest = await newPerson(kit.freshTester(), { ...lead, code });
  const till = await phone('till', 5554, lead);
  const pay = await phone('pay', 5556, lead);
  for (const [one, name] of [
    [till, 'till'],
    [pay, 'pay'],
  ]) {
    await one.adb('install', apk(name));
    await one.adb('install', played(name));
    const log = openSync(path.join('/tmp/two-phones', `played-${name}.log`), 'a');
    const line = ['-s', one.serial, 'shell', 'am', 'instrument', '-w', `app.intafaced.${name}.test/app.intafaced.${name}.Played`];
    spawn(path.join(process.env.ANDROID_HOME, 'platform-tools/adb'), line, { detached: true, stdio: ['ignore', log, log] }).unref();
    await until(`${name} listens`, async () => (await one.shell('cat /proc/net/unix')).includes(`@intafaced-${name}`), 60_000);
    one.radio = await one.line(`intafaced-${name}`);
  }
  const call = async (to, body) => {
    const headers = { 'content-type': 'application/json', origin: app };
    const r = await fetch(app + to, { method: 'POST', headers, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${to}: ${r.status} ${await r.text()}`);
    return r.json();
  };
  // Android's own apps have such windows too.
  const ours = await until('the till’s window', async () => {
    const window = `webview_devtools_remote_${await till.shell('pidof app.intafaced.till')}`;
    return (await till.shell('cat /proc/net/unix')).includes(`@${window}`) && window;
  });
  const counter = await Page.open(await till.line(ours), (url) => url.includes(HOST));
  // Signed out, the app opens at the till, and its own button leads to the door.
  await counter.press('Sign in');
  await counter.says('Can’t get in?');
  if (/Passkey/.test(await counter.text())) throw new Error('the app offers a passkey, which it can’t use');
  await new Promise((later) => setTimeout(later, 800));
  await till.snap(path.join(kit.here.out, 'sign-in-till.png'));
  await signInOn(counter, shop, { code, to: '/my/till' });
  await counter.press('Choose a name');
  const name = `cafe_${shop.handle.slice(-8)}`;
  await counter.fill('Customers see', name);
  await counter.press('Take it');
  await counter.press('Good');
  await counter.says('What for?');
  await call('/api/get-paid/v1/open/practice/dollars', { wallet: guest.wallet, amount: '500' });

  // The app's own button opens the person's browser over it.
  const [x, y] = await pay.button('Open INTAFACED');
  await pay.shell(`input tap ${x} ${y}`);
  await until('the browser', async () => (await pay.shell('cat /proc/net/unix')).includes('@chrome_devtools_remote'), 60_000);
  const browser = await pay.line('chrome_devtools_remote');
  const home = await Page.open(browser, (url) => url.includes(HOST));
  await signInOn(home, guest, { code });
  home.close();
  const chain = async (method, params) => {
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
    const headers = { 'content-type': 'application/json' };
    const r = await (await fetch(`http://127.0.0.1:${CHAIN_PORTS.gate}`, { method: 'POST', headers, body })).json();
    if (r.error) throw new Error(`${method}: ${r.error.message}`);
    return r.result;
  };
  const word = (wallet) => wallet.slice(2).toLowerCase().padStart(64, '0');
  /** What lies in a wallet by the network itself, in millionths of a dollar. */
  const dollars = async (wallet) => BigInt(await chain('eth_call', [{ to: DOLLAR, data: `0x70a08231${word(wallet)}` }, 'latest']));
  /** Every amount that the network has moved out of the customer's wallet, and where to. */
  const left = async () => {
    const topics = ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', `0x${word(guest.wallet)}`];
    const logs = await chain('eth_getLogs', [{ address: DOLLAR, fromBlock: '0x0', toBlock: 'latest', topics }]);
    return logs.map((l) => ({ units: BigInt(l.data), toShop: l.topics[2].endsWith(word(shop.wallet)) }));
  };
  return { till, pay, counter, browser, name, shop, guest, dollars, left, door: mine };
}

const shown = (amount) => `$${Number(amount).toFixed(2)}`;
/** Types a sale at the till and waits until its code stands there. Gives back the sale's link. */
export async function sell({ counter, shop }, amount, title) {
  await counter.fill('Amount in dollars', amount);
  await counter.fill('What for?', title);
  await counter.press(`Show code for ${shown(amount)}`);
  await counter.says('Hold their phone to the back of this one');
  const code = await counter.run(() => location.pathname.split('/').at(-1));
  return `${ORIGIN}/pay/${code}#to=${shop.wallet.toLowerCase()}`;
}
/** The same sale in our own app, where the customer's phone opens it. */
export const inApp = (link) => link.replace(`${ORIGIN}/pay/`, `${ORIGIN}/my/till/pay/`);
/** Whether a page shows this sale, whatever stands behind the #. */
export const isBill = (url, link) => url.split('#')[0] === inApp(link).split('#')[0];
/** The bill that the tap has opened in the customer's browser, and not the one of an earlier tap. */
export const billOf = ({ browser }, link, before) => Page.open(browser, (url, id) => isBill(url, link) && id !== before);
