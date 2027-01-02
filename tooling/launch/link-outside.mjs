// Who is outside on the day of a payment by link, and what the owner's file says then. Every key here is made for this one run.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { ROOT } from './stack.mjs';
import { ownerFile, worldOutside } from './settings.mjs';

worldOutside();
const names = ['nino', 'phantom', 'paid', 'payer', 'stranger'];
writeFileSync('/root/keys.json', JSON.stringify(Object.fromEntries(names.map((n) => [n, `0x${randomBytes(32).toString('hex')}`]))), {
  mode: 0o600,
});
// viem isn't here yet, and docker is: the image of the practice network knows how to read an address off a key.
const keys = JSON.parse(execFileSync('cat', ['/root/keys.json'], { encoding: 'utf8' }));
const address = (key) =>
  execFileSync(
    'docker',
    ['run', '--rm', '-e', 'K', '--entrypoint', 'sh', 'ghcr.io/foundry-rs/foundry:v1.5.1', '-c', 'cast wallet address "$K"'],
    { encoding: 'utf8', env: { ...process.env, K: key } },
  ).trim();
const at = Object.fromEntries(names.map((n) => [n, address(keys[n])]));
writeFileSync('/root/addresses.json', JSON.stringify(at));
writeFileSync('/root/values', `COMMIT=${process.env.COMMIT}\nNINO=${at.nino}\nPHANTOM=${at.phantom}\nPAID=${at.paid}\n`);
ownerFile(ROOT, 'test', ({ env, own }) => {
  // The lines of the page. The network's node is the copy on this machine; on the day it is a company's.
  // The machine runs as production, which refuses what calls itself a test. The owner's file has those blank, or decided.
  const madeUp = /TEST|^test-|"test|test-owner-values/;
  for (const values of [env, ...Object.values(own)])
    for (const name of Object.keys(values)) if (madeUp.test(values[name])) delete values[name];
  Object.assign((own['svc-protocol'] ??= {}), {
    PROTOCOL_REPRESENTATION_TEXT: 'I am not located in, or acting for anyone in, a region where this service is not available.',
    PROTOCOL_REPRESENTATION_VERSION: '2027-01',
    PROTOCOL_VENUE_CONNECTION_TTL_SECONDS: '86400',
  });
  env.PROTOCOL_CHAIN_ID = '8453';
  // Made up, one country and a named rehearsal: the founders' own list and sentence stand in their file, and without one the door stays shut.
  env.INTAFACED_SANCTIONS_REGIONS = 'KP:rehearsal';
  env.INTAFACED_SANCTIONS_LIST_SOURCE = 'link-rehearsal-2027-01-02';
  env.REGISTRATION_OPEN = 'false';
  env.GET_PAID = 'on';
  own['svc-trade'] = { REAL_MONEY_FOUNDERS: `${at.nino},${at.phantom}` };
  own['svc-get-paid'] = {
    GET_PAID_CHAIN_ID: '8453',
    GET_PAID_RPC_URL: 'http://door:8545',
    GET_PAID_TOKEN: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    GET_PAID_EXPLORER: 'https://basescan.org',
    GET_PAID_TRADING_PAYS_FROM: 'none',
  };
});
console.log(at);
