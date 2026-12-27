#!/usr/bin/env node
// Opens the app in real Safari on Apple's iPhone simulator beside the practice stack, and takes pictures: a test browser leaves the blur out of
// its own pictures, so they can't say whether the words of a page show through the glass that lies over them.
//   node tooling/strangers/windows-practice-stack.mjs --run node tooling/strangers/iphone-look.mjs --out <folder>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const out = process.argv[process.argv.indexOf('--out') + 1];
fs.mkdirSync(out, { recursive: true });
const sim = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 240_000 });
const state = process.env.LOCAL_STACK_STATE;
const ready = JSON.parse(fs.readFileSync(path.join(state, 'win-stack-ready.json'), 'utf8'));
const phones = Object.entries(JSON.parse(sim('list', 'devices', 'available', '-j')).devices)
  .flatMap(([runtime, all]) => all.filter((d) => /^iPhone/.test(d.name)).map((d) => ({ runtime: runtime.split('.').at(-1), ...d })))
  .filter((d) => /^iPhone \d+( Pro)?$/.test(d.name));
const newest = [...new Set(phones.map((d) => d.runtime))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1);
const phone = phones.find((d) => d.runtime === newest);
console.log(
  'simulators',
  JSON.stringify(phones.map((d) => `${d.runtime} ${d.name}`)),
  'takes',
  phone.runtime,
  phone.name,
  'app',
  ready.customerUrl,
);
sim('boot', phone.udid);
sim('bootstatus', phone.udid, '-b');
const look = async (name, address, ms) => {
  sim('openurl', phone.udid, `${ready.customerUrl}${address}`);
  for (const [i, after] of ms.entries()) {
    await wait(after);
    sim('io', phone.udid, 'screenshot', '--type=png', path.join(out, `${name}-${i}.png`));
  }
};
await look('home', '/home', [25_000, 15_000]);
await look('markets', '/trade', [15_000]);
await look('coin', '/coin/BTC', [15_000]);
await look('home-again', '/home', [12_000]);
fs.writeFileSync(path.join(out, 'phone.json'), JSON.stringify({ phone: phone.name, runtime: phone.runtime }, null, 1));
