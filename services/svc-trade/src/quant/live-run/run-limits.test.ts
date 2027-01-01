import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount as a, ZERO } from '@intafaced/ledger-client/money';
import {
  lossAtStop,
  openingRefusal,
  raises,
  tighter,
  type Exposure,
  type Opening,
  type PersonFigures,
  type Reserved,
  type RunFigures,
  type RunLimits,
} from './run-limits.js';

const LIMITS: RunLimits = {
  maxOrder: a('1000'),
  maxOpen: a('2000'),
  maxLeverage: a('3'),
  dailyLoss: a('50'),
  totalLoss: a('120'),
  ordersPerMinute: 4,
  markets: ['BTC-PERP', 'ETH-PERP'],
};
const RUN: RunFigures = { equity: a('1000'), day: ZERO, total: ZERO, open: [] };
const NOBODY: PersonFigures = { limit: null, reached: false, day: ZERO, lossAtStops: ZERO };
const NOTHING: Reserved = { ofRun: [], ofPerson: ZERO, lastMinute: 0 };
const order = (over: Partial<Opening> = {}): Opening => ({
  symbol: 'BTC-PERP',
  notional: a('500'),
  lossAtStop: a('20'),
  marketLeverage: a('40'),
  alone: null,
  ...over,
});
const held = (notional: string, loss: string): Exposure => ({
  symbol: 'BTC-PERP',
  notional: a(notional),
  lossAtStop: a(loss),
  marketLeverage: a('40'),
});

type Over = { limits?: Partial<RunLimits>; run?: Partial<RunFigures>; person?: Partial<PersonFigures>; reserved?: Partial<Reserved> };
const figuresOf = (over: Over) => ({
  run: { ...RUN, ...over.run },
  person: { ...NOBODY, ...over.person },
  reserved: { ...NOTHING, ...over.reserved },
});
const asked = (over: Over = {}, one: Opening = order()) =>
  openingRefusal({ ...LIMITS, ...over.limits }, figuresOf(over), one)?.limit ?? null;

describe('what a run may open', () => {
  // Catches: a limit that is written down and never asked, or that refuses the last dollar it allows.
  it.each([
    ['market', { limits: { markets: ['ETH-PERP'] } }, { limits: { markets: ['BTC-PERP'] } }],
    ['order', { limits: { maxOrder: a('499.99') } }, { limits: { maxOrder: a('500') } }],
    ['open', { run: { open: [held('1500.01', '1')] } }, { run: { open: [held('1500', '1')] } }],
    ['open', { reserved: { ofRun: [held('1500.01', '1')] } }, { reserved: { ofRun: [held('1500', '1')] } }],
    ['leverage', { run: { equity: a('166') } }, { run: { equity: a('167') } }],
    ['leverage', { run: { equity: ZERO } }, {}],
    [
      'margin',
      { run: { equity: a('30') }, limits: { maxLeverage: a('50') } },
      { run: { equity: a('33') }, limits: { maxLeverage: a('50') } },
    ],
    ['pace', { reserved: { lastMinute: 4 } }, { reserved: { lastMinute: 3 } }],
    ['daily_loss', { run: { day: a('-30.01') } }, { run: { day: a('-30') } }],
    ['daily_loss', { run: { open: [held('10', '30.01')] } }, { run: { open: [held('10', '30')] } }],
    ['daily_loss', { reserved: { ofRun: [held('10', '30.01')] } }, { reserved: { ofRun: [held('10', '30')] } }],
    ['total_loss', { run: { total: a('-100.01') } }, { run: { total: a('-100') } }],
  ] as const)('%s: refuses just past it and allows it whole', (code, past, whole) => {
    expect(asked(past)).toBe(code);
    expect(asked(whole)).toBeNull();
  });

  // Catches: a trade that only the money set aside for it stands behind, judged as if all of the account did.
  it('opens a trade that stands alone only where its stop comes clearly before the forced close', () => {
    const alone = (stop: string, forcedAt: string | null) =>
      asked({}, order({ alone: { reference: a('100'), stop: a(stop), forcedAt: forcedAt === null ? null : a(forcedAt) } }));
    expect([alone('90', '94'), alone('96', '94.01'), alone('110', '106'), alone('104', '105.99')]).toEqual(Array(4).fill('margin'));
    expect([alone('96', '94'), alone('104', '106'), alone('96', '0')]).toEqual([null, null, null]);
    expect([alone('96', null), alone('96', '104')]).toEqual(['margin', 'margin']);
  });

  // Catches: money that stands behind one trade alone, or what that one made, counted behind the others; and a market judged by the leverage of another.
  it('leaves enough behind everything that shares the account, whatever opens beside it', () => {
    const shared = (over: Partial<Exposure> = {}): Exposure => ({
      symbol: 'ETH-PERP',
      notional: a('900'),
      lossAtStop: a('90'),
      marketLeverage: a('10'),
      ...over,
    });
    const limits = { maxOpen: a('9000'), maxLeverage: a('9'), dailyLoss: a('900'), totalLoss: a('900') };
    const apart = (setAside: string) => order({ setAside: a(setAside), alone: { reference: a('100'), stop: a('96'), forcedAt: a('60') } });
    const beside = (one: Opening, ...open: Exposure[]) => asked({ limits, run: { open } }, one);
    // $1,000, less $90 at the stop and the $90 that stay behind $900 at 10x.
    expect([beside(apart('820'), shared()), beside(apart('820.01'), shared())]).toEqual([null, 'margin']);
    // Alone there is nothing that it could take money from.
    expect(beside(apart('999'))).toBeNull();
    // $90 + $20 at the stops, $90 + $12.50 that stay.
    const own = (setAside: string) => shared({ symbol: 'SOL-PERP', setAside: a(setAside), lossAtStop: a('5') });
    expect([beside(order(), shared(), own('787.5')), beside(order(), shared(), own('787.51'))]).toEqual([null, 'margin']);
    // A market whose largest leverage nobody knows keeps all of its worth.
    expect([beside(order(), shared({ marketLeverage: undefined })), beside(order(), shared())]).toEqual(['margin', null]);
  });

  // Catches: a second part, bought lower, whose stop lies beyond the price at which the exchange closes the whole trade by force.
  it('counts every part of a trade down to the farthest stop in its market', () => {
    const limits = { maxOpen: a('9000'), maxLeverage: a('20'), dailyLoss: a('900'), totalLoss: a('900') };
    const part = (isLong: boolean, at: string, size = '10', symbol = 'BTC-PERP') => ({
      symbol,
      stop: { isLong, size: a(size), at: a(at) },
    });
    const first = (isLong: boolean, symbol?: string) => ({ ...held('900', '50'), ...part(isLong, isLong ? '85' : '115', '10', symbol) });
    const asks = (isLong: boolean, at: string, equity: string, symbol?: string) =>
      asked(
        { limits, run: { equity: a(equity), open: [first(isLong, symbol)] } },
        order({ notional: a('90'), lossAtStop: a('10'), ...part(isLong, at, '1') }),
      );
    // $50 and $10 at their own stops and $24.75 that stay. The first one goes $5 further with each of its 10, down to the stop of the second.
    expect([asks(true, '80', '134.75'), asks(true, '80', '134.74')]).toEqual([null, 'margin']);
    expect([asks(false, '120', '134.75'), asks(false, '120', '134.74')]).toEqual([null, 'margin']);
    // The new one goes further where the first one's stop is the farther one.
    expect([asks(true, '86', '85.75'), asks(true, '86', '85.74')]).toEqual([null, 'margin']);
    // Another market has nothing to do with it.
    expect(asks(true, '80', '200', 'ETH-PERP')).toBeNull();
    expect([asks(true, '80', '110', 'ETH-PERP'), asks(true, '80', '110')]).toEqual([null, 'margin']);
  });

  // Catches: a gain of the day that buys room for a loss larger than the person allowed.
  it('never counts a gain as more room', () => {
    expect(asked({ run: { day: a('500'), total: a('500') } }, order({ lossAtStop: a('50.01') }))).toBe('daily_loss');
    expect(asked({ person: { limit: a('10'), day: a('500') } }, order({ lossAtStop: a('10.01') }))).toBe('person_daily_loss');
    expect(asked({ run: { day: a('-25') }, person: { limit: a('40'), day: a('500') } }, order({ lossAtStop: a('15.01') }))).toBe(
      'person_daily_loss',
    );
  });

  // Catches: a person with $100 a day who loses it on the desk and once more in every run.
  it('counts the desk and every run against the one limit of the person', () => {
    // The desk lost 60 and run A lost 30. Run B asks.
    const person = { limit: a('100'), day: a('-90') };
    expect(asked({ person }, order({ lossAtStop: a('20') }))).toBe('person_daily_loss');
    expect(asked({ person }, order({ lossAtStop: a('5') }))).toBeNull();
    expect(asked({ person }, order({ lossAtStop: a('10') }))).toBeNull();
    expect(asked({ person: { ...person, lossAtStops: a('6') } }, order({ lossAtStop: a('5') }))).toBe('person_daily_loss');
    expect(asked({ person, reserved: { ofPerson: a('6') } }, order({ lossAtStop: a('5') }))).toBe('person_daily_loss');
  });

  // Catches: "$4.176857" and "$4.2" on somebody's page, a loss that reads smaller or a rest that reads larger than it is, and a coin of a tenth of a cent
  // that would be closed "at $0.00".
  it('says in whole cents why it left a trade out, and never makes it look as if it fitted', () => {
    const says = (over: Over, one: Opening): string | undefined =>
      openingRefusal({ ...LIMITS, ...over.limits }, figuresOf(over), one)?.message;
    const loses = (loss: string): Opening => order({ lossAtStop: a(loss) });
    expect(says({ limits: { dailyLoss: a('4.2') }, run: { day: a('-1.603069') } }, loses('4.176857'))).toBe(
      'this trade can lose $4.18, and $2.59 is left of the $4.20 you let it lose today',
    );
    expect(says({ run: { total: a('-120') } }, loses('4.1'))).toBe(
      'this trade can lose $4.10, and $0 is left of the $120 you let it lose in total',
    );
    // Too much by less than a cent still reads as too much.
    expect(says({ person: { limit: a('10') } }, loses('10.000001'))).toBe(
      'this trade can lose $10.01, and $10 is left of the $10 you may lose today with everything you trade',
    );
    expect(says({ limits: { maxOrder: a('499.995') } }, order())).toBe('an order of $500 is more than the $499.99 you allowed for one');
    expect(says({ limits: { maxOpen: a('499.995') } }, order())).toBe('$500 would be open, and you allowed $499.99');
    expect(says({ run: { equity: a('166') } }, order())).toBe('leverage would be 3.02x, and you allowed 3x');
    const cheap = { reference: a('0.0021'), stop: a('0.0019'), forcedAt: a('0.00195') };
    expect(says({}, order({ alone: cheap }))).toContain('by force at $0.00195, too close to its stop at $0.0019:');
  });

  // Catches: a limit that was reached and opens again as soon as a price comes back.
  it('stays closed for the day once the person reached their limit', () => {
    expect(asked({ person: { limit: a('100'), reached: true } }, order({ lossAtStop: a('0.01') }))).toBe('person_day_over');
  });
});

describe('a changed limit', () => {
  // Catches: a raise that counts at once because another limit went down in the same change.
  it('takes the tighter side of each at once', () => {
    const to = { ...LIMITS, dailyLoss: a('80'), maxOrder: a('100'), markets: ['ETH-PERP', 'SOL-PERP'], ordersPerMinute: 9 };
    expect(raises(LIMITS, to)).toBe(true);
    expect(tighter(LIMITS, to)).toEqual({ ...LIMITS, maxOrder: a('100'), markets: ['ETH-PERP'] });
    expect(raises(LIMITS, tighter(LIMITS, to))).toBe(false);
  });
});

// Catches: a loss at the stop that leaves out a fee, or is rounded in favour of the trade.
it('counts the way to the stop and the fees of both sides, rounded up', () => {
  const feeBps = { entry: a('4.5'), exit: a('4.5') };
  // 0.01 × 1,000 = 10. Fees: 0.01 × 100,000 × 0.00045 = 0.45, and 0.01 × 99,000 × 0.00045 = 0.4455.
  expect(formatAmount(lossAtStop({ size: a('0.01'), from: a('100000'), stop: a('99000'), feeBps }))).toBe('10.8955');
  expect(formatAmount(lossAtStop({ size: a('0.01'), from: a('99000'), stop: a('100000'), feeBps }))).toBe('10.8955');
  const least = a('0.000000000000000001');
  expect(lossAtStop({ size: least, from: a('1'), stop: a('0.5'), feeBps })).toBe(3n * least);
});
