import { compareWays, type Bill, type Quote } from './quote.js';
import { readShop, type ScannedShop } from './scan.js';

export interface Route {
  way: 'qr' | 'card' | 'bank';
  totalMinor: string | null;
  why: string | null;
}

/** Read-only local bank. A national sticker is not a merchant agreement.
 * The test till is the only merchant that has supplied acceptance and a binding price. */
export function testCounter(provider: string) {
  if (provider !== 'stand-in') throw new Error('No approved bank connector.');
  return {
    inspect(raw: string): (ScannedShop & { ways: Route[] }) | null {
      const shop = readShop(raw);
      if (!shop) return null;
      const ways: Route[] = [
        { way: 'qr', totalMinor: null, why: 'No connected bank can confirm this shop or its exchange rate.' },
        { way: 'card', totalMinor: null, why: 'Ask the shop whether it takes cards.' },
      ];
      return { ...shop, ways };
    },
    bill(input: { id: string; minor: string; state: string }, now: number): Route[] {
      if (!input.id || !/^[1-9]\d{0,11}$/.test(input.minor)) return [];
      const bill: Bill = { merchant: input.id, minor: BigInt(input.minor), currency: 'USD', debitCurrency: 'USDC' };
      const card: Quote = {
        ...bill,
        way: 'card',
        principal: bill.minor,
        fee: 0n,
        remainder: 0n,
        accepted: input.state === 'open',
        until: now + 1,
      };
      if (input.state !== 'open')
        return [
          { way: 'card', totalMinor: null, why: input.state === 'checking' ? 'Checking the first payment.' : 'This bill is closed.' },
        ];
      const bank: Quote = { ...card, way: 'bank', principal: null, fee: null, accepted: false };
      return compareWays(bill, [card, bank], { now, waiting: false }).map((q) => ({
        way: q.way === 'card' ? 'card' : 'bank',
        totalMinor: q.total?.toString() ?? null,
        why: q.reason,
      }));
    },
  };
}
