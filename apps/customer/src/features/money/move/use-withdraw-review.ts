import { useMemo, useState } from 'react';
import { useSession } from '../../session';
import { canonicalAmount, createVenueAccountApi, useWallet, walletHides, type WithdrawalRoute } from '../../protocol';
import { num } from '../../../data';
import { useResource } from '../../../shared/resource';
import { moveCopy } from './move-copy';
import { WAY_CHANGED, arrivesOf, defaultWay, withdrawWays } from './move-flow';
import { arrivesIn, wayFees } from './way-words';

/** What a withdrawal outside the Move money sheet shows before it is confirmed: the same way, fee, time and network the sheet picks. */
export function useWithdrawReview(owner: string, asset: string | null, coin: string, amount: string) {
  const { t } = moveCopy.useCopy();
  const { api } = useSession();
  const wallet = useWallet();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const [asked, setAsked] = useState(0);
  const terms = useResource(
    (signal) => (asset ? account.withdrawalTerms(owner, asset, signal) : Promise.resolve({ ok: true as const, data: null })),
    `withdraw-review:${owner}:${asset ?? ''}:${asked}`,
  );
  const reading = terms.resource.status === 'loading';
  const hides = (chainId: number) => walletHides(wallet.connected?.info.rdns, chainId);
  const read = terms.resource.status === 'ready' ? (terms.resource.data?.value ?? null) : null;
  const way = defaultWay(withdrawWays(read), hides);
  const moving = canonicalAmount(amount);
  const lands = moving === null ? null : arrivesOf(moving, way.fees);
  const taken = way.fees.networkFee.known ? way.fees.networkFee.value : null;
  const tooSmall = moving !== null && /[1-9]/.test(moving) && taken !== null && lands === null;
  const lines = reading
    ? [{ label: t('Line network fee'), value: t('Reading') }]
    : [
        ...(way.network === null ? [] : [{ label: t('Line network'), value: way.network }]),
        { label: t('Line arrives'), value: arrivesIn(way.arrivalSeconds, t) },
        ...wayFees(way, way.fees, coin, t),
        ...(lands === null ? [] : [{ label: t('Line you get'), value: `${num.exactPrice(lands)} ${coin}` }]),
      ];
  const hidden = way.chainId !== null && hides(way.chainId);
  const warning = tooSmall
    ? t('Way too small', { amount: num.exactPrice(taken ?? '0'), asset: coin })
    : hidden
      ? t('Way hidden', { wallet: wallet.connected?.info.name ?? t('Place wallet'), network: way.network ?? '' })
      : null;
  const route: WithdrawalRoute | undefined = way.route;
  return {
    route,
    network: way.network,
    lines,
    warning,
    ready: !reading && !tooSmall,
    /** The words for a refusal that means this review is out of date, after asking for the new terms. Null for any other refusal. */
    changed(code: string | undefined): string | null {
      const why = code ? WAY_CHANGED[code] : undefined;
      if (!why) return null;
      setAsked((n) => n + 1);
      return t(why, { network: way.network ?? '' });
    },
  };
}
