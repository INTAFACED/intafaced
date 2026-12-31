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

export const chainKeptPath = (state = localStackState()) => path.join(state, 'test-chain-kept.json');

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
    nextIn(Math.max(KEEP_EVERY_MS, (now() - from) * KEEP_AT_MOST));
  };
  nextIn(KEEP_EVERY_MS);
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
