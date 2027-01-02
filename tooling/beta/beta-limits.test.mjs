import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { chainCopyLimit, FUNDER_WARN_TESTERS, funderLimit, readLimits } from './beta-limits.mjs';

const FUNDER = '0x47e03ee499ba8efff97d8e6459ae2c64e8b28dc6';
const NOW = Date.parse('2026-11-27T09:30:20Z');

const minuteLine = (minute, weight) => JSON.stringify({ msg: 'hl.venue_weight_minute', limit: 1200, minute, weight, byType: {} });

test('the funder warns once its free TEST USDC covers fewer than FUNDER_WARN_TESTERS testers, and says how many it covers', () => {
  const low = funderLimit({ funder: FUNDER, free: '68' });
  assert.equal(low.state, 'warn');
  assert.match(low.line, /68 free TEST USDC/);
  assert.match(low.line, /covers 2 testers/);
  assert.match(low.line, new RegExp(FUNDER));
  assert.match(funderLimit({ funder: FUNDER, free: '25.925291' }).line, /covers 0 testers/);
  const edge = String(26 * FUNDER_WARN_TESTERS);
  assert.equal(funderLimit({ funder: FUNDER, free: edge }).state, 'ok');
  assert.equal(funderLimit({ funder: FUNDER, free: `${26 * FUNDER_WARN_TESTERS - 1}.99999999` }).state, 'warn');
  assert.match(funderLimit({ funder: FUNDER, free: '1000' }).line, /covers 38 testers/);
});

test('the funder is unread, never ok, when its address or balance could not be read', () => {
  const noFunder = funderLimit({ funder: null, free: null });
  assert.equal(noFunder.state, 'unread');
  assert.match(noFunder.line, /funder is not named/);
  const noRead = funderLimit({ funder: FUNDER, free: null, error: 'testnet info spotClearinghouseState: HTTP 500' });
  assert.equal(noRead.state, 'unread');
  assert.match(noRead.line, /HTTP 500/);
});

// Catches: 87 minutes without a copy of the TEST chain, said only in a log nobody reads (#23600).
test('a copy of the TEST chain older than 15 minutes is a warning that names when it was made', () => {
  const ago = (minutes) => NOW - minutes * 60_000;
  const of = (kept, startedAt = ago(300)) => chainCopyLimit({ kept, startedAt, now: NOW });
  assert.equal(of({ savedAt: ago(14) }).state, 'ok');
  const old = of({ savedAt: ago(87) });
  assert.equal(old.state, 'warn');
  assert.match(old.line, /2026-11-27T08:03:20/);
  assert.equal(of(null).state, 'warn', 'none at all, hours after the start');
  assert.equal(of(null, ago(3)).state, 'ok');
  assert.equal(of({ savedAt: ago(87) }, null).state, 'unread', 'no chain runs');
});

test('readLimits on the owner provider reports wallet-provider as unread while paid-signatures tracks monthly spend (#12498)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'beta-limits-turnkey-'));
  const paths = {
    testnet: path.join(root, 'testnet-funded.json'),
    invited: path.join(root, 'invited.json'),
    venueLog: path.join(root, 'test-venue.log'),
    protocolLog: path.join(root, 'protocol.log'),
  };
  fs.writeFileSync(paths.testnet, JSON.stringify({ funder: FUNDER, accounts: {} }));
  fs.writeFileSync(paths.invited, JSON.stringify({ tokens: {} }));
  fs.writeFileSync(paths.venueLog, `${minuteLine('2026-11-27T09:29:00.000Z', 10)}\n`);
  fs.writeFileSync(
    paths.protocolLog,
    `${JSON.stringify({ msg: 'protocol.paid_signatures', month: '2026-11', count: 12, ceiling: 400, at: new Date(NOW).toISOString() })}\n`,
  );
  const limits = await readLimits(paths, {
    now: NOW,
    seatLimit: '50',
    walletProvider: 'turnkey',
    paidCeiling: 400,
    spotFree: async () => '500',
  });
  const wallet = limits.find((l) => l.name === 'wallet-provider');
  const paid = limits.find((l) => l.name === 'paid-signatures');
  assert.equal(wallet?.state, 'unread');
  assert.match(wallet?.line ?? '', /embeddedWallet\.outcome is service-only/);
  assert.equal(paid?.state, 'ok');
  assert.equal(paid?.line, 'paid signatures this month: 12 of 400');
});
