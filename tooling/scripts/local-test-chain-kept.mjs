/**
 * What the TEST chain holds, kept outside its memory: every wallet, block and transfer. A start after a stop or a crash goes on from there,
 * so what arrived in a tester's wallet is still in it (#19054, #19077).
 */
import fs from 'node:fs';
import path from 'node:path';
import { localStackState } from './local-test-facts.mjs';

/** A chain of a week is written in about two seconds and read back in as many. On a full machine it takes longer. */
export const CHAIN_KEEP_BUDGET_MS = 60_000;
const KEEP_EVERY_MS = 120_000;
/** The chain answers nobody while it writes itself out: that never takes more than one part in this many of its time. */
const KEEP_AT_MOST = 200;
/** But never longer than this between two: on a full machine one copy took 23 seconds, the next came 78 minutes later, and a restart loses what lies between. */
const KEEP_AT_LEAST_EVERY_MS = 600_000;
/** A chain that writes itself out is silent too, for as long as CHAIN_KEEP_BUDGET_MS. Twice that is no copy any more. */
export const CHAIN_SILENT_MS = 120_000;
const LOOK_EVERY_MS = 10_000;

export const chainKeptPath = (state = localStackState()) => path.join(state, 'test-chain-kept.json');

/** When the newest copy was made, without reading all of it. Null: there is none. */
export function chainKeptAt(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(64);
    const at = /^{"savedAt":(\d+),/.exec(head.toString('latin1', 0, fs.readSync(fd, head, 0, head.length, 0)));
    return at ? Number(at[1]) : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** `ask` calls the chain. Written beside the last one and then put in its place, so a crash meanwhile leaves the last one whole. */
export async function keepChain({ ask, file, now = Date.now }) {
  // The height first: a block that comes while the chain writes itself out is then one more than was promised, never one that is missing.
  const block = Number(await ask('eth_blockNumber', []));
  const state = await ask('anvil_dumpState', []);
  if (typeof state !== 'string' || state.length <= 2) throw new Error('the TEST chain gave no state');
  const next = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(next, JSON.stringify({ savedAt: now(), block, state }), { mode: 0o600 });
  fs.renameSync(next, file);
  return { block };
}

/** `seeded`: the chain holds what it should. An empty one that has just started never takes the place of what was kept. */
export function keepChainEvery({ ask, file, seeded, warn = console.error, now = Date.now, later = setTimeout }) {
  let timer = null;
  let over = false;
  const nextIn = (ms) => {
    if (over) return;
    timer = later(() => void round(), ms);
    timer?.unref?.();
  };
  const round = async () => {
    const from = now();
    try {
      if (seeded()) await keepChain({ ask, file, now });
    } catch (err) {
      warn(`the TEST chain was not kept: ${err.message}`);
    }
    nextIn(Math.min(KEEP_AT_LEAST_EVERY_MS, Math.max(KEEP_EVERY_MS, (now() - from) * KEEP_AT_MOST)));
  };
  nextIn(KEEP_EVERY_MS);
  return () => {
    over = true;
    clearTimeout(timer);
  };
}

/**
 * A chain can stand still while its process runs: it takes a connection and never answers (#23244). Whoever counts processes sees nothing, so it is
 * asked for its block number, and `frozen` is called once when it has been silent for `silentMs`. At least three questions have to go unanswered:
 * after the machine itself slept, the clock alone says nothing about the chain. `ask` gives up by itself.
 */
export function watchChain({ ask, frozen, silentMs = CHAIN_SILENT_MS, everyMs = LOOK_EVERY_MS, now = Date.now, later = setTimeout }) {
  let timer = null;
  let over = false;
  let answeredAt = now();
  let unanswered = 0;
  const next = () => {
    if (over) return;
    timer = later(() => void look(), everyMs);
    timer?.unref?.();
  };
  const look = async () => {
    try {
      await ask('eth_blockNumber', []);
      answeredAt = now();
      unanswered = 0;
    } catch {
      unanswered += 1;
    }
    if (over) return;
    const silent = now() - answeredAt;
    if (unanswered >= 3 && silent >= silentMs) {
      over = true;
      frozen(silent);
    } else next();
  };
  next();
  return () => {
    over = true;
    clearTimeout(timer);
  };
}

/** Puts what was kept into a chain that has just started. Null: nothing was. One that can't be put back is set aside, never written over. */
export async function putChainBack({ ask, file, say }) {
  if (!fs.existsSync(file)) return null;
  try {
    const { state, block, savedAt } = JSON.parse(fs.readFileSync(file, 'utf8'));
    await ask('anvil_loadState', [state]);
    const at = Number(await ask('eth_blockNumber', []));
    if (at < block) throw new Error(`it stands at block ${at}, and block ${block} was kept`);
    return { block, savedAt };
  } catch (err) {
    fs.renameSync(file, `${file}.refused`);
    say(`  chain: what it held could not be put back (${err.message}); it is set aside in ${file}.refused`);
    return null;
  }
}

/** Anvil calls a block final once this many lie on it. */
const FINAL_AFTER = 64;

/**
 * A chain that was put back knows its older blocks, but not what stood in them, and its final block is one of those: whoever asks there is refused until
 * as many new ones have come, at their usual pace about five minutes (#22193). So they are made at once. They all say the time it is now: with any time
 * between them the chain's clock would run ahead, and a signed payment would end too early.
 */
export async function runFromNow({ ask, now = Date.now }) {
  // The copy brings the time it was made with it, so what a person sends now would say it was sent then.
  await ask('evm_setTime', [Math.floor(now() / 1000)]);
  await ask('anvil_mine', [`0x${FINAL_AFTER.toString(16)}`, '0x0']);
}
