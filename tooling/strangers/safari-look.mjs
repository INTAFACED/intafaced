#!/usr/bin/env node
// Opens the app in the Safari that is installed on this Mac, beside the practice stack, and takes pictures of the screen: a test browser leaves
// the blur out of its own pictures, so they can't say whether Home shows through a page that lies over it.
//   node tooling/strangers/windows-practice-stack.mjs --run node tooling/strangers/safari-look.mjs --out <folder>
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const out = process.argv[process.argv.indexOf('--out') + 1];
fs.mkdirSync(out, { recursive: true });
const ready = JSON.parse(fs.readFileSync(path.join(process.env.LOCAL_STACK_STATE, 'win-stack-ready.json'), 'utf8'));
const version = execFileSync('defaults', ['read', '/Applications/Safari.app/Contents/Info', 'CFBundleShortVersionString'], {
  encoding: 'utf8',
}).trim();
const system = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim();
console.log('Safari', version, 'on macOS', system);
fs.writeFileSync(path.join(out, 'safari.json'), JSON.stringify({ version, system }));
const shot = (name) => {
  const r = spawnSync('screencapture', ['-x', path.join(out, `${name}.png`)], { encoding: 'utf8', timeout: 20_000 });
  console.log(name, r.status, r.stderr);
};
const look = async (name, address, ms) => {
  execFileSync('open', ['-a', 'Safari', `${ready.customerUrl}${address}`]);
  await wait(ms);
  const wide = spawnSync('osascript', ['-e', 'tell application "Safari" to set bounds of front window to {0, 25, 1440, 900}'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (wide.status) console.log('the window keeps its size', wide.stderr);
  await wait(3000);
  shot(name);
};
await look('home', '/home', 25_000);
await look('coin', '/coin/BTC', 15_000);
await look('markets', '/trade', 12_000);
shot('last');
