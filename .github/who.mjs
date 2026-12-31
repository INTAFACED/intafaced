// Public chain data only: may dollars that somebody borrowed by hand leave the exchange? Says no address, only what followed what.
import { setTimeout as pause } from 'node:timers/promises';
let last = 0;
async function info(body) {
  for (let i = 0; i < 6; i++) {
    const rest = last + 1050 - Date.now(); if (rest > 0) await pause(rest); last = Date.now();
    const a = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (a?.ok) return a.json(); await pause(5000 * (i + 1));
  }
  return null;
}
const N = Number(process.env.N ?? 300), PART = Number(process.env.PART ?? 0), PARTS = Number(process.env.PARTS ?? 1), from = Date.UTC(2026, 8, 18);
const { holders } = await (await fetch('https://api.hypurrscan.io/holders/HYPE')).json();
const all = Object.entries(holders).filter(([a, n]) => n > 200 && n < 3_000_000 && !/^0x(0{20}|2{10}|f{10})/.test(a)).sort((a, b) => b[1] - a[1]).map(([a]) => a).slice(0, N).filter((_, i) => i % PARTS === PART);
let seen = 0, asked = 0; const modes = {};
for (const user of all) {
  const s = await info({ type: 'borrowLendUserState', user }); asked++;
  const usd = s?.tokenToState?.find(([t]) => t === 0)?.[1]; const owes = Number(usd?.borrow?.value ?? 0);
  if (!(owes > 1)) continue;
  const mode = await info({ type: 'userAbstraction', user }); modes[mode] = (modes[mode] ?? 0) + 1;
  if (mode === 'portfolioMargin') continue;
  const [spot, led] = [await info({ type: 'spotClearinghouseState', user }), await info({ type: 'userNonFundingLedgerUpdates', user, startTime: from })];
  const has = Number(spot?.balances?.find((b) => b.coin === 'USDC')?.total ?? 0);
  seen++;
  console.log(`\n#${seen} mode ${mode}, owes ${owes.toFixed(0)}, USDC there ${has.toFixed(0)}, entries ${led?.length}`);
  let at = null, shown = 0;
  for (const { time, delta: d } of led ?? []) {
    const op = d.type === 'borrowLend' ? `${d.type}/${d.operation}` : d.type;
    if (/borrow/i.test(op) && /borrow$/i.test(op)) at = time;
    if (at === null || shown++ > 14) continue;
    const { user: _u, destination, sourceDex, destinationDex, ...rest } = d; delete rest.hash;
    const way = destination ? (destination.toLowerCase() === user.toLowerCase() ? 'to self' : /^0x20{20}/.test(destination) ? 'to the system' : _u?.toLowerCase() === user.toLowerCase() ? 'to somebody else' : 'came in') : '';
    console.log(`  +${((time - at) / 60000).toFixed(1)} min ${op} ${d.token ?? 'USDC'} ${d.amount ?? d.usdc ?? ''} ${way} ${sourceDex ?? ''}>${destinationDex ?? ''} ${d.nonce !== undefined ? '' : ''}`);
  }
  if (seen >= Number(process.env.MOST ?? 25)) break;
}
console.log(`\nasked ${asked}, borrowers by mode ${JSON.stringify(modes)}, by hand ${seen}`);
