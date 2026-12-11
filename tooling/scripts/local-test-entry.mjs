#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOUNDER_VAULT_NAME } from './local-test-founders.mjs';
import { approverSessions, founderSignIns, founderTotp, makeContext } from './local-test-gates.mjs';
import { readLatestEmailConfirmToken } from './local-test-state.mjs';

import { OUTBOX_NAME } from './local-test-facts.mjs';

export { OUTBOX_NAME };
const CONFIRM_WAIT_MS = 20_000;
const DEVICE_WAIT_MS = 10_000;

export function deviceCodesMailedTo(text, email) {
  const want = String(email ?? '')
    .trim()
    .toLowerCase();
  return String(text ?? '')
    .split('\n')
    .filter((line) => line.startsWith('LOCAL-TEST ') && line.includes(' purpose=new-device-code '))
    .filter((line) => /(?:^|\s)email=(\S+)/.exec(line)?.[1].toLowerCase() === want)
    .map((line) => ({
      expires: /(?:^|\s)expires=(\S+)/.exec(line)?.[1] ?? null,
      code: /(?:^|\s)code=(\d{6})(?:\s|$)/.exec(line)?.[1] ?? null,
    }));
}

export function waitingDeviceCode(text, email, now = new Date()) {
  const live = deviceCodesMailedTo(text, email).filter((m) => m.code && m.expires && Date.parse(m.expires) > now.getTime());
  return live.at(-1) ?? null;
}

const outbox = (ctx) => {
  const file = path.join(ctx.paths.stateDir, OUTBOX_NAME);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

function founderOf(ctx, key) {
  if (key !== 'a' && key !== 'b') throw new Error('usage: local-test-entry.mjs code|device a|b');
  const file = path.join(ctx.paths.stateDir, FOUNDER_VAULT_NAME);
  const vault = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  const founder = founderSignIns(vault).find((f) => f.key === key);
  if (!founder) throw new Error(`the founder pair in ${FOUNDER_VAULT_NAME} is not enrolled yet: start the local test stack first`);
  return founder;
}

export async function confirmFounderAddress(ctx, key) {
  const founder = founderOf(ctx, key);
  const token = (await approverSessions(ctx))[key].token;
  const me = await ctx.edge.query('identity', 'me', undefined, token);
  if (me.status !== 200) throw new Error(`identity me refused (${me.status})`);
  const verified = async () => (await ctx.edge.query('identity', 'me', undefined, token)).json?.result?.data?.emailVerified === true;
  if (me.json?.result?.data?.emailVerified === true) return 'already confirmed';
  const before = readLatestEmailConfirmToken(outbox(ctx), founder.email);
  const asked = await ctx.edge.mutate('identity', 'auth.requestEmailConfirmation', {}, token);
  if (asked.status !== 200) throw new Error(`identity refused the confirmation email (${asked.status}): ${asked.text.slice(0, 300)}`);
  const until = Date.now() + CONFIRM_WAIT_MS;
  let confirmToken;
  while ((confirmToken = readLatestEmailConfirmToken(outbox(ctx), founder.email)) === before) {
    if (Date.now() > until) {
      if (await verified()) return 'already confirmed';
      throw new Error(`no confirmation email reached ${OUTBOX_NAME} for ${founder.handle}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const confirmed = await ctx.edge.mutate('identity', 'auth.confirmEmail', { token: confirmToken });
  if (confirmed.status !== 200) throw new Error(`identity refused the confirmation (${confirmed.status}): ${confirmed.text.slice(0, 300)}`);
  return 'confirmed';
}

async function main() {
  const [cmd, key] = process.argv.slice(2);
  if ((cmd !== 'code' && cmd !== 'device') || (key !== 'a' && key !== 'b')) {
    console.error('usage: node tooling/scripts/local-test-entry.mjs code|device a|b');
    process.exit(2);
  }
  const ctx = await makeContext({ log: () => {}, shareSessions: true });
  const founder = founderOf(ctx, key);
  if (cmd === 'code') {
    const address = await confirmFounderAddress(ctx, key);
    console.log(`LOCAL TEST founder ${founder.handle}: address ${address}`);
    console.log(`one-time code: ${await founderTotp(ctx, key, founder.totpSecret)} (about 30 seconds; a used code never works twice)`);
  } else {
    const until = Date.now() + DEVICE_WAIT_MS;
    let waiting;
    while (!(waiting = waitingDeviceCode(outbox(ctx), founder.email)) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!waiting) {
      console.error(`no device code is waiting for ${founder.handle}: sign in on the new browser first, then run this again`);
      process.exit(1);
    }
    console.log(`device code for ${founder.handle}: ${waiting.code} (until ${waiting.expires})`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`refusing: ${err.message ?? err}`);
    process.exit(1);
  });
}
