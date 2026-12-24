// Terminate the TEST venue process during the transaction, or as soon as it has committed and before it can answer.
import { world, person, market, send } from '../../packages/venue-practice/src/practice.testkit.ts';
import { PracticeStore } from '../../packages/venue-practice/src/store.ts';
const [, , path, seed, side, when] = process.argv;
const w = world({ path });
w.live('BTC', { bid: '99999', ask: '100000', mark: '100000' });
const point = when === 'during' ? 'write' : 'commit';
const original = PracticeStore.prototype[point];
PracticeStore.prototype[point] = function (change) {
  const returned = original.call(this, change);
  if (change.fills.length) process.exit(when === 'during' ? 86 : 87);
  return returned;
};
await send(
  w,
  person('edge-' + seed),
  market(side, { price: side === 'buy' ? '103000' : '97000', amount: '0.01', clientOrderKey: 'test:cut:' + seed }),
);
throw Error('transaction did not reach cut');
