// Our till and an iPhone without an app of ours, as steps of a walk on a Mac. The till is our own page and our own tag (apps/mobile/tap/talk). Only
// the radio is played: a simulator has none. What the tag says goes through Apple's own reader of such messages, and then to Safari.
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { iphone, leadHere, until } from './iphone.mjs';

const run = (command, args) => promisify(execFile)(command, args, { maxBuffer: 1 << 28 });
const TALK = 'apps/mobile/tap/talk/src/main/kotlin/app/intafaced/tap';
const hex = (bytes) => Buffer.from(bytes).toString('hex').toUpperCase();

/** The till's tag, as our Android app has it. */
export async function tillTag(origin, wasRead) {
  const jar = path.join(process.env.RUNNER_TEMP, 'till.jar');
  await run('kotlinc', [`${TALK}/Bill.kt`, `${TALK}/TillTag.kt`, 'apps/mobile/iphone/played/Till.kt', '-include-runtime', '-d', jar]);
  const child = spawn('java', ['-cp', jar, 'TillKt', origin], { stdio: ['pipe', 'pipe', 'inherit'] });
  const waiting = [];
  createInterface({ input: child.stdout }).on('line', (line) => (line === 'read' ? wasRead() : waiting.shift()?.(line.slice(2))));
  const say = (line) => new Promise((done) => (waiting.push(done), child.stdin.write(`${line}\n`)));
  return { show: (link) => say(`bill ${link}`), say, end: () => child.kill() };
}

/** What an iPhone does by itself when it is held to a tag (NFC Forum, Type 4 Tag). Gives back the message on it, or null where there is none. */
export async function held(tag, said = []) {
  const ask = async (command) => {
    const answer = await tag.say(command);
    said.push([command, answer]);
    return answer.endsWith('9000') ? Buffer.from(answer.slice(0, -4), 'hex') : null;
  };
  if (!(await ask('00A4040007D276000085010100')) || !(await ask('00A4000C02E103'))) return null;
  const about = await ask('00B000000F');
  await ask(`00A4000C02${hex(about.subarray(9, 11))}`);
  const length = (await ask('00B0000002')).readUInt16BE(0);
  const atOnce = Math.min(about.readUInt16BE(3), 255);
  let message = Buffer.alloc(0);
  while (message.length < length) {
    const at = 2 + message.length;
    message = Buffer.concat([message, await ask(`00B0${hex([at >> 8, at & 255])}${hex([Math.min(atOnce, length - message.length)])}`)]);
  }
  return hex(message);
}

/** The shop at its till in a browser that carries the same small bridge as our Android till. */
export async function shopAt(t, origin) {
  const { page } = t;
  const shop = { link: '', reads: 0 };
  const hear = (what) => page.evaluate((data) => globalThis.intafacedTill.onmessage?.({ data }), what).catch(() => {});
  shop.tag = await tillTag(origin, () => {
    shop.reads += 1;
    void hear('read');
  });
  await page.exposeFunction('tillShows', async (link) => {
    shop.link = link;
    await shop.tag.show(link);
    if (link) await hear('ready');
  });
  await page.addInitScript(() => {
    globalThis.intafacedTill = { onmessage: null, postMessage: (link) => void globalThis.tillShows(link) };
  });
  await page.goto(`${origin}/my/till`);
  return shop;
}

/** Types a sale and waits for its code. */
export async function sell({ page }, shop, amount, title) {
  await page.getByLabel('Amount in dollars', { exact: true }).fill(amount);
  await page.getByLabel('What for?', { exact: true }).fill(title);
  await page.getByRole('button', { name: `Show code for $${Number(amount).toFixed(2)}`, exact: true }).click();
  return until('the bill at the till', () => shop.link, 20_000);
}

/** The phone, with our address leading to this Mac. */
export async function phoneFor(kit) {
  await leadHere(kit.HOST, Number(kit.here.door.split(':').at(-1)));
  return iphone({ cert: path.join(process.env.RUNNER_TEMP, 'door', 'cert.pem') });
}
