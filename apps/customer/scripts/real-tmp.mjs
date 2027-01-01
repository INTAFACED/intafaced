import { readFileSync } from 'node:fs';
const { ALL } = await import('../src/next/speech/app/spanish/all.ts');
const { saidBy } = await import('../src/next/speech/app/says.ts');
const { NAMES } = await import('../src/next/live/markets/words.ts');
const said = saidBy(ALL, Object.values(NAMES));
const V = { base: 'BTC', coin: 'BTC', coinOf: 'BTC', quote: 'USDC', asset: 'USDC', symbol: 'ETH', exchange: 'Hyperliquid', network: 'Base', fullDay: '14 January', day: '14 January', clock: '14:05', who: 'Bo', name: 'BTC', short: '0x12…34ab', from: 'trading', to: 'your wallet' };
let n = 0;
for (const t of readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean)) {
  let k = 0;
  const x = t.replace(/\{(#?\w*)\}/g, (_, a) => V[a] ?? (/cash|dollars|Cents/i.test(a) ? '$' + ++k + '0.25' : ['0.5', '12.25', '3', '1,200'][k++ % 4]));
  const out = said(x);
  if (out === x || out == null) { n++; console.log('EN ', x); } else if (process.argv[3]) console.log('OK ', x, '\n    ', out);
}
console.log(n);
