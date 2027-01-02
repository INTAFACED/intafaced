import { BANK_CARDS_SALE, BANK_CARDS_TILL_READY } from '@intafaced/contracts/bank-cards-2-procedures';
import { plain, cmp } from '../../../base/dec.ts';
import type { TillCards } from '../../../plug/rooms/till.ts';
import { pressed } from '../../pay/asked.ts';
import type { RoomDeps } from '../index.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { createCard } from './index.ts';

function minor(amount: string) {
  const decimal = plain(amount);
  if (!/^(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?$/.test(decimal) || cmp(decimal, '0') <= 0) throw new Error('This price can’t be paid by card.');
  const [whole, fraction = ''] = decimal.split('.');
  return (whole + fraction.padEnd(2, '0')).replace(/^0+/, '');
}

export function saleCards(deps: CheckoutDeps & Pick<RoomDeps, 'running'> & Partial<Pick<RoomDeps, 'sign' | 'brought'>>): TillCards {
  const { api, userId } = deps;
  const cards = createCard(deps);
  const open = () => {
    const now = deps.running.read();
    return now.is === 'known' && ['get-paid', 'bank'].every((name) => now.value.some((one) => one.name === name));
  };
  const check = async () => {
    const owner = userId.read();
    if (!owner || !open()) return null;
    const answer = await api().call(BANK_CARDS_TILL_READY, undefined);
    return userId.read() === owner && open() && answer.ok && answer.data.ready && answer.data.checkout ? owner : null;
  };
  const { sign } = deps;
  return {
    ...(sign && {
      walletOffer: async (amount: string) => {
        if (!userId.read() || !deps.address.read()) return [];
        const [everyday, more] = await Promise.all([
          import('./checkout.ts').then((m) => m.walletChoice(deps, amount)).catch(() => null),
          import('./more.ts').then((m) => m.moreChoices(deps, amount)).catch(() => null),
        ]);
        // One that can't be read right now can't pay either. The wallet itself stands below them.
        return [...(everyday ? [everyday] : []), ...(more ?? [])];
      },
      payWalletCard: (page, choice, confirmed) =>
        pressed({ ...deps, sign }, async (now) => (await import('./checkout.ts')).payWithCard(now, page, choice, confirmed)),
      heardOwner: async (code, payment) => (await import('./checkout.ts')).heardOwner(deps, code, payment),
    }),
    async offer(amount, shop) {
      try {
        minor(amount);
        const owner = await check();
        if (!owner) return null;
        const options = await cards.list();
        for (const card of options) {
          if (owner !== userId.read()) return null;
          if (
            card.status !== 'active' ||
            card.assetId !== 'USDC' ||
            cmp(card.perAuthorizationLimit, amount) < 0 ||
            (card.onlyCategory && card.onlyCategory !== '5999') ||
            (card.onlyMerchant && card.onlyMerchant !== shop)
          )
            continue;
          const report = await cards.report(card.id);
          if (owner === userId.read() && open() && report.available && cmp(report.available, amount) >= 0)
            return { id: card.id, tail: card.panTail };
        }
      } catch {
        /* The wallet remains available on its own. */
      }
      return null;
    },
    async send(id, code, amount, action) {
      const owner = await check();
      if (!owner) throw new Error('This card checkout isn’t available.');
      const input = { id, code, minor: minor(amount) };
      const refresh = () => {
        if (owner !== userId.read()) throw new Error('The account changed. Open the sale again.');
        deps.again(`next-get-paid:${owner}:morning`, `next-get-paid:${owner}:sale:${code}`, `next-get-paid::page:${code}`, 'card');
      };
      let heard = false;
      for (let i = 0; i <= 8; i++) {
        if (i > 0) await new Promise<void>((done) => setTimeout(done, 1200));
        if (owner !== userId.read()) throw new Error('The account changed. Open the sale again.');
        const res = await api()
          .call(BANK_CARDS_SALE, { ...input, action: i === 0 ? action : 'read' })
          .catch(() => null);
        refresh();
        if (res?.ok) {
          heard = true;
          if (res.data.state === 'declined') return 'declined';
          if (res.data.state !== 'checking') {
            deps.moved();
            return 'taken';
          }
        } else if (res && !['uncertain', 'unreachable', 'invalid_response'].includes(res.reason)) {
          throw new Error('Check this sale again. It hasn’t been confirmed.');
        }
        if (action === 'back') break;
      }
      deps.moved();
      return heard ? 'taken' : 'unanswered';
    },
  };
}
