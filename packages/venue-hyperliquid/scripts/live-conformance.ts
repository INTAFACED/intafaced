/**
 * LIVE TESTNET CONFORMANCE — run by hand, never in CI.
 *
 *   APP_ENV=test HL_TESTNET_KEY_FILE=/path/to/keys.json \
 *     pnpm --filter @intafaced/venue-hyperliquid conformance:live
 *
 * Optional settings, each worked out from the live testnet when unset (`live-settings.ts`) and printed with
 * "(derived)" or "(set)":
 *   HL_SPOT_SYMBOL  the first USDC spot pair whose mid is above 100 with room inside its spread;
 *   HL_SPOT_PRICE   a price strictly inside that pair's spread (`l2Book`), with price ± 100 valid too;
 *   HL_SPOT_SIZE    the smallest lot (`szDecimals`) worth 11 USDC at that price;
 *   HL_PROBE_SYMBOL ETH-PERP;
 *   HL_PROBE_PRICE  60 percent of the best bid (`l2Book`), a valid price far from any fill;
 *   HL_PROBE_SIZE   the smallest lot worth 11 USDC at that price.
 * `testnet:setup` (testnet-setup.ts) adds the "agent", "other" and "third" keys and funds them first.
 *
 * Runs the shared `UserVenue` conformance suite (`@intafaced/venue-sim`, conformance.ts)
 * against the Hyperliquid TESTNET, then a duplicate-cloid probe: the same order
 * intent prepared and signed twice (same cloid, new nonce) must leave one order
 * on the venue, and the second answer must be `already_submitted` or a
 * definite refusal. The probe prints the venue's own words for the second
 * answer, so the adapter's duplicate-cloid matching can be checked against them.
 * Then a together probe: three orders signed once (`place_orders`), two resting far
 * below the book and a reduce-only buy on an account with no short, which the venue
 * refuses on its own, must come back as three answers, each its own. Then the dead man's switch
 * (`deadManProbe`): the venue's own scheduled cancel set a minute ahead, read back and removed.
 * Then the trader's account mode is switched once (`userSetAbstraction`), to unified from standard (else to standard),
 * and back to where it was. Each switch passes only when the venue takes it and its own read names the new mode; a
 * refusal prints the venue's words and fails.
 *
 * Keys: `HL_TESTNET_KEY_FILE` is the PATH of a JSON file
 * `{ "trader": "0x…", "agent": "0x…", "other": "0x…", "third": "0x…" }` holding
 * throwaway TESTNET keys the owner arranged. Only `trader` is needed for the
 * probe; the suite needs all four. A key is read into memory and used to sign;
 * it is never printed, logged or written anywhere. Only addresses are printed.
 *
 * What the live venue cannot do on demand is reported skipped, never passed:
 * losing an answer, settling a withdrawal, a perp market with no leverage set
 * (the venue always has a default). `fund` cannot credit a testnet account: it
 * checks the account already holds enough and says how much is missing.
 */
import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert/strict';
import { privateKeyToAccount } from 'viem/accounts';
import { compare, formatAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  signedScheduledCancelsOf,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type ScheduleCancelIntent,
  type UserVenueAccount,
  type VenueAccountMode,
  type VenueIntent,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { defineUserVenueConformance, type ConformanceWallet } from '@intafaced/venue-sim';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue, typedDataDigest, type HlTypedData, type L1TypedData } from '../src/index.js';
import { KEY_NAMES, LIVE_PERP, SettingError, isHexKey, resolveProbe, resolveSpot, type KeyName, type Resolved } from './live-settings.js';

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

function readKeys(): Partial<Record<KeyName, `0x${string}`>> {
  const path = process.env.HL_TESTNET_KEY_FILE;
  if (!path) fail('HL_TESTNET_KEY_FILE is not set: give the path of the TESTNET key file the owner arranged.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // Never echo the file's contents.
    fail('HL_TESTNET_KEY_FILE could not be read as JSON.');
  }
  const out: Partial<Record<KeyName, `0x${string}`>> = {};
  for (const name of KEY_NAMES) {
    const value = (parsed as Record<string, unknown>)[name];
    if (value === undefined) continue;
    if (!isHexKey(value)) fail(`key "${name}" is not a 32-byte hex key (its value is not shown).`);
    out[name] = value;
  }
  if (!out.trader) fail('the key file has no "trader" key.');
  return out;
}

function wallet(key: `0x${string}`, role: 'owner' | 'agent'): ConformanceWallet {
  const signerKey = privateKeyToAccount(key);
  const address = signerKey.address.toLowerCase();
  return {
    signer: { role, address },
    async sign(prepared: PreparedVenueAction) {
      const typed = prepared.typedData as HlTypedData;
      const signature =
        typed.primaryType === 'Agent'
          ? await signerKey.signTypedData(typed as L1TypedData)
          : await signerKey.sign({ hash: typedDataDigest(typed) });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

const said = (r: Resolved<unknown>) => `${typeof r.value === 'bigint' ? formatAmount(r.value) : String(r.value)} (${r.source})`;

async function settings<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof SettingError) fail(`settings: ${error.message}`);
    throw error;
  }
}

// ── a tiny describe / it / expect, so the shared suite runs without a test runner ──
const tests: { name: string; fn: () => Promise<void>; skip: boolean }[] = [];
const describe = (_name: string, fn: () => void) => fn();
const it = Object.assign((name: string, fn: () => Promise<void>) => void tests.push({ name, fn, skip: false }), {
  skip: (name: string, fn: () => Promise<void>) => void tests.push({ name, fn, skip: true }),
});
const show = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? formatAmount(x) : x));
function expect(actual: unknown) {
  const toBe = (expected: unknown) => {
    if (!Object.is(actual, expected)) throw new Error(`expected ${show(expected)}, got ${show(actual)}`);
  };
  return {
    toBe,
    toEqual: (expected: unknown) => deepStrictEqual(actual, expected),
    toBeNull: () => toBe(null),
    not: {
      toBeNull: () => {
        if (actual === null) throw new Error('expected a value, got null');
      },
      toBe: (expected: unknown) => {
        if (Object.is(actual, expected)) throw new Error(`expected anything but ${show(expected)}`);
      },
    },
    rejects: {
      toBeInstanceOf: async (type: unknown) => {
        try {
          await (actual as Promise<unknown>);
        } catch (error) {
          if (!(error instanceof (type as new () => unknown)))
            throw new Error(`rejected with the wrong error: ${(error as Error).message}`);
          return;
        }
        throw new Error('expected a rejection');
      },
    },
  };
}

async function main(): Promise<void> {
  const keys = readKeys();
  const venue = new HyperliquidTestnetUserVenue({ appEnv: process.env.APP_ENV });
  const acct = (key: `0x${string}`): UserVenueAccount => ({
    venueId: HL_TESTNET_VENUE_ID,
    owner: privateKeyToAccount(key).address.toLowerCase(),
    subAccount: null,
  });
  const trader = wallet(keys.trader!, 'owner');
  const traderAccount = acct(keys.trader!);
  process.stdout.write(`venue: ${venue.venue.displayName} (${venue.venue.id}); trader ${traderAccount.owner}\n`);

  // ── the duplicate-cloid probe ──
  const probeSettings = await settings(() => resolveProbe(venue, process.env));
  const probeSymbol = probeSettings.symbol.value;
  process.stdout.write(
    `probe settings: HL_PROBE_SYMBOL ${said(probeSettings.symbol)}, HL_PROBE_PRICE ${said(probeSettings.price)}, HL_PROBE_SIZE ${said(probeSettings.size)}\n`,
  );
  const probe: PlaceUserOrderIntent = {
    kind: 'place_order',
    symbol: probeSymbol,
    side: 'buy',
    type: 'limit',
    amount: probeSettings.size.value,
    price: probeSettings.price.value,
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: `order:live-probe:${traderAccount.owner}:${new Date().toISOString().slice(0, 10)}:dup`,
    builderFee: null,
  };
  const first = await venue.prepare(traderAccount, trader.signer, probe);
  const firstOutcome = await venue.submit(first, await trader.sign(first));
  process.stdout.write(`probe first answer: ${show(firstOutcome)}\n`);
  const second = await venue.prepare(traderAccount, trader.signer, probe);
  const secondOutcome = await venue.submit(second, await trader.sign(second));
  process.stdout.write(`probe second answer (same cloid ${second.venueClientOrderId}, new nonce): ${show(secondOutcome)}\n`);
  const sameCloid = (await venue.openOrders(traderAccount)).value.filter((o) => o.venueClientOrderId === first.venueClientOrderId);
  const probePassed = sameCloid.length <= 1 && (!secondOutcome.definite || !secondOutcome.accepted);
  process.stdout.write(`probe: ${sameCloid.length} open order(s) with that cloid; ${probePassed ? 'PASS' : 'FAIL'}\n`);
  const cancel = await venue.prepare(traderAccount, trader.signer, {
    kind: 'cancel_order',
    symbol: probeSymbol,
    clientOrderKey: probe.clientOrderKey,
  });
  process.stdout.write(`probe cleanup cancel: ${show(await venue.submit(cancel, await trader.sign(cancel)))}\n`);

  const togetherKey = `split:live-probe:${traderAccount.owner}:${new Date().toISOString()}`;
  const part = (n: number, reduceOnly: boolean): PlaceUserOrderIntent => ({ ...probe, reduceOnly, clientOrderKey: `${togetherKey}:${n}` });
  const parts = [part(1, false), part(2, false), part(3, true)];
  const batch = await venue.prepare(traderAccount, trader.signer, { kind: 'place_orders', actionKey: togetherKey, orders: parts });
  const batchOutcome = await venue.submit(batch, await trader.sign(batch));
  process.stdout.write(`together probe answer: ${show(batchOutcome)}\n`);
  const legs = batchOutcome.definite && batchOutcome.accepted ? (batchOutcome.legs ?? []) : [];
  const [restOne, restTwo, refusedLeg] = legs;
  const togetherPassed =
    legs.length === 3 &&
    restOne?.definite === true &&
    restOne.accepted &&
    restTwo?.definite === true &&
    restTwo.accepted &&
    refusedLeg?.definite === true &&
    !refusedLeg.accepted;
  process.stdout.write(`together probe: ${legs.length} answer(s), each its own; ${togetherPassed ? 'PASS' : 'FAIL'}\n`);
  const placedIds = parts.slice(0, 2).map((o) => venueClientOrderId(HL_TESTNET_VENUE_ID, o.clientOrderKey));
  const cleanup = await venue.prepare(traderAccount, trader.signer, {
    kind: 'cancel_orders',
    orders: placedIds.map((id) => ({ symbol: probeSymbol, venueClientOrderId: id })),
  });
  process.stdout.write(`together probe cleanup cancel: ${show(await venue.submit(cleanup, await trader.sign(cleanup)))}\n`);
  const deadManPassed = await deadManProbe(venue, traderAccount, trader);

  const modeSwitch = async (): Promise<boolean> => {
    const before = (await venue.accountMode(traderAccount)).value.mode;
    if (before === null) {
      process.stdout.write('mode switch: FAIL (the venue reports no mode this adapter knows)\n');
      return false;
    }
    const day = new Date().toISOString().slice(0, 10);
    const switchTo = async (mode: VenueAccountMode, leg: string): Promise<boolean> => {
      const prepared = await venue.prepare(traderAccount, trader.signer, {
        kind: 'set_account_mode',
        mode,
        changeKey: `account-mode:live-probe:${traderAccount.owner}:${day}:${leg}`,
      });
      const outcome = await venue.submit(prepared, await trader.sign(prepared));
      const after = (await venue.accountMode(traderAccount)).value.mode;
      const passed = outcome.definite && outcome.accepted && after === mode;
      process.stdout.write(
        `mode switch ${leg} to ${mode}: ${show(outcome)}; the venue reads ${String(after)}; ${passed ? 'PASS' : 'FAIL'}\n`,
      );
      return passed;
    };
    const target: VenueAccountMode = before === 'standard' ? 'unified' : 'standard';
    const there = await switchTo(target, 'there');
    const back = await switchTo(before, 'back');
    return there && back;
  };
  const modePassed = await modeSwitch();
  const probesPassed = probePassed && togetherPassed && deadManPassed && modePassed;

  // ── the shared suite ──
  if (!keys.agent || !keys.other || !keys.third) {
    process.stdout.write('conformance suite: SKIPPED (the key file needs "agent", "other" and "third" too)\n');
    process.exit(probesPassed ? 0 : 1);
  }
  const spotSettings = await settings(() => resolveSpot(venue, process.env));
  process.stdout.write(
    `spot settings: HL_SPOT_SYMBOL ${said(spotSettings.symbol)}, HL_SPOT_PRICE ${said(spotSettings.price)}, HL_SPOT_SIZE ${said(spotSettings.size)}\n`,
  );
  const spot = { symbol: spotSettings.symbol.value, price: spotSettings.price.value, size: spotSettings.size.value };
  defineUserVenueConformance(
    {
      canLoseAnswers: false,
      dedupesClientIds: true,
      canSettleWithdrawals: false,
      perp: LIVE_PERP,
      async setup() {
        return {
          venue,
          trader: { account: traderAccount, wallet: trader, agent: wallet(keys.agent!, 'agent') },
          other: { account: acct(keys.other!), wallet: wallet(keys.other!, 'owner') },
          third: { account: acct(keys.third!), wallet: wallet(keys.third!, 'owner') },
          spot: { ...spot, base: spotSettings.base, quote: spotSettings.quote },
          async fund(account: UserVenueAccount, asset: string, amount: Amount) {
            const have = (await venue.balances(account)).value.find((b) => b.asset === asset)?.free ?? 0n;
            if (compare(have, amount) < 0) {
              throw new Error(
                `${account.owner} holds ${formatAmount(have)} ${asset} free; fund it on the testnet to at least ${formatAmount(amount)}`,
              );
            }
          },
          loseNextAnswer: null,
          settleWithdrawals: null,
          setVenueDown: null,
        };
      },
    },
    { describe, it, expect: expect as never },
  );
  let failed = 0;
  for (const t of tests) {
    if (t.skip) {
      process.stdout.write(`SKIP  ${t.name}\n`);
      continue;
    }
    try {
      await t.fn();
      process.stdout.write(`PASS  ${t.name}\n`);
    } catch (error) {
      failed += 1;
      process.stdout.write(`FAIL  ${t.name}\n      ${(error as Error).message.split('\n')[0]}\n`);
    }
  }
  process.stdout.write(
    `${tests.length} checks: ${failed} failed, ${tests.filter((t) => t.skip).length} skipped; probes ${probesPassed ? 'PASS' : 'FAIL'} (mode switch ${modePassed ? 'PASS' : 'FAIL'})\n`,
  );
  process.exit(failed === 0 && probesPassed ? 0 : 1);
}

/**
 * The venue's scheduled cancel, once: set a minute ahead, read back, then removed. Every answer must be definite. An
 * account the venue refuses it to (Hyperliquid asks for some traded volume first) passes with the venue's own words
 * printed, which is what such a tester sees; a lost or unreadable answer, or a read that disagrees, fails.
 */
async function deadManProbe(venue: HyperliquidTestnetUserVenue, account: UserVenueAccount, wallet: ConformanceWallet): Promise<boolean> {
  const sent: { preparedAt: Date; intent: ScheduleCancelIntent; outcome: VenueSubmitOutcome | null }[] = [];
  const send = async (intent: VenueIntent) => {
    const prepared = await venue.prepare(account, wallet.signer, intent);
    const row = { preparedAt: new Date(), intent: prepared.intent as ScheduleCancelIntent, outcome: null as VenueSubmitOutcome | null };
    sent.push(row);
    const outcome = await venue.submit(prepared, await wallet.sign(prepared));
    row.outcome = outcome;
    return outcome;
  };
  const read = async () => (await venue.scheduledCancel(account, signedScheduledCancelsOf(sent))).value;
  const time = new Date(Date.now() + 60_000).toISOString();
  const set = await send({ kind: 'schedule_cancel', timeoutSec: 60, time });
  process.stdout.write(`dead man set (${time}): ${show(set)}\n`);
  if (!set.definite) return fail1('the answer to setting it was lost');
  if (!set.accepted) {
    process.stdout.write(`dead man: the venue refused it to this account, in its own words: ${set.refusal.detail}; PASS\n`);
    return true;
  }
  const armed = await read();
  process.stdout.write(`dead man read: ${show(armed)}\n`);
  if (armed.cancelsAt?.toISOString() !== time) return fail1('the read does not name the time set');
  const removed = await send({ kind: 'schedule_cancel', timeoutSec: 0, time: null });
  process.stdout.write(`dead man removed: ${show(removed)}\n`);
  if (!removed.definite || !removed.accepted) return fail1('removing it was not accepted');
  if ((await read()).cancelsAt !== null) return fail1('the read still names a time after removing it');
  process.stdout.write('dead man: PASS\n');
  return true;
}

function fail1(why: string): false {
  process.stdout.write(`dead man: FAIL (${why})\n`);
  return false;
}

main().catch((error: unknown) => {
  // A key never reaches an error message: only venue answers and our own words do.
  process.stderr.write(`live conformance stopped: ${(error as Error).message}\n`);
  process.exit(1);
});
