import { describe, expect, it } from 'vitest';
import { BASE, QUOTE, draft, orderOf, reviewAndPlace } from './desk';
import { claimsOf, identityCall, type Issued } from './identity';
import { fund, ledgerAvailable, newCustomer, until } from './stack';
import { taxCall } from './tax';

type LotBook = {
  method: string;
  indicator: string;
  realizedUsd: string | null;
  residuals: string[];
  sales: Array<{ assetId: string; qty: string; proceedsUsd: string | null; costUsd: string | null; realizedUsd: string | null }>;
  assets: Array<{ assetId: string; openQty: string; openCostUsd: string | null; held: string }>;
};

describe('pro trader: profit and loss', () => {
  it('reads a bought lot as open, then realises the gain once it is sold', async () => {
    const seller = await newCustomer();
    const subject = await newCustomer({ kycTier: 'full' });
    const buyer = await newCustomer();
    await fund(seller.userId, BASE, '1');
    await fund(subject.userId, QUOTE, '1000');
    await fund(buyer.userId, QUOTE, '1000');
    const claims = claimsOf(
      (await identityCall<Issued>('auth.login', { identifier: subject.account.email, password: subject.account.password }, null))
        .accessToken,
    );

    orderOf((await reviewAndPlace(seller.trade, draft({ side: 'sell', price: '77', amount: '0.1' }))).placed);
    const bought = orderOf((await reviewAndPlace(subject.trade, draft({ side: 'buy', price: '77', amount: '0.1' }))).placed);
    await until('buy filled', async () => {
      const got = await subject.trade.order(bought);
      return got.ok && got.data.status === 'closed' ? true : undefined;
    });
    await until('base credited', async () => ((await ledgerAvailable(subject.userId, BASE)) === '0.1' ? true : undefined));

    const open = await until('open lot listed', async () => {
      const got = await taxCall('lotBook', undefined, claims);
      expect(got.status, got.body).toBe(200);
      const book = got.data as LotBook;
      return book.assets.find((a) => a.assetId === BASE)?.openQty === '0.1' ? book : undefined;
    });
    expect(open.indicator).toBe('indicator_not_tax_advice');
    expect(open.method).toBe('FIFO');
    expect(open.assets.find((a) => a.assetId === BASE)).toMatchObject({ openQty: '0.1', openCostUsd: '7.7', held: '0.1' });
    expect(open.sales).toEqual([]);
    expect(open.realizedUsd).toBeNull();

    orderOf((await reviewAndPlace(buyer.trade, draft({ side: 'buy', price: '133', amount: '0.1' }))).placed);
    const sold = orderOf((await reviewAndPlace(subject.trade, draft({ side: 'sell', price: '133', amount: '0.1' }))).placed);
    await until('sell filled', async () => {
      const got = await subject.trade.order(sold);
      return got.ok && got.data.status === 'closed' ? true : undefined;
    });
    await until('proceeds credited', async () => ((await ledgerAvailable(subject.userId, BASE)) === '0' ? true : undefined));

    const closed = await until('sale listed', async () => {
      const book = (await taxCall('lotBook', undefined, claims)).data as LotBook;
      return book.sales.length === 1 ? book : undefined;
    });
    expect(closed.sales[0]).toMatchObject({ assetId: BASE, qty: '0.1', proceedsUsd: '13.3', costUsd: '7.7', realizedUsd: '5.6' });
    expect(closed.realizedUsd).toBe('5.6');
    expect(closed.residuals).toEqual([]);

    const lifo = (await taxCall('lotBook', { method: 'LIFO' }, claims)).data as LotBook;
    expect(lifo).toMatchObject({ method: 'LIFO', realizedUsd: '5.6' });
    expect((await taxCall('lotBook', { method: 'NOPE' }, claims)).status).toBeGreaterThanOrEqual(400);
  });
});
