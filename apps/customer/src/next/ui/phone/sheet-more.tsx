/**
 * Every sheet on the phone except a coin page itself: forms, reviews, receipts, payments, wallet swaps, markets and account. Loaded apart from
 * `sheet.tsx` so opening a coin page never downloads or parses the other 24 sheets ahead of it.
 */
import { useContext, useEffect, useMemo, type JSX } from 'react';
import { InShop } from '../../speech/in-shop.tsx';
import { HouseIs, Sign, type House } from '../columns/kit.tsx';
import { PageOf } from '../columns/pages.tsx';
import { Times } from '../columns/times.tsx';
import { PhoneSureWallet, PhoneSwap, PhoneWalletOrder, PhoneWalletPlace } from '../from-wallet/phone.tsx';
import { GoOnPaying, PhoneCollect, PhonePaid, PhonePay, PhoneSurePay } from '../pay/phone.tsx';
import { AccountSheet } from '../you/sheet.tsx';
import { AddMoney } from './add.tsx';
import { PhoneDeal } from './deal.tsx';
import { AlertForm, CloseForm, ExitForm, MarginForm, SellForm, SendForm, ShiftForm, TradeForm } from './forms.tsx';
import type { Any } from './opens.ts';
import { MarketsList } from './room-markets.tsx';
import { PhoneLeave, PhoneSure, PhoneSureMoney, PhoneSureSell } from './sure.tsx';
import { ShareTrade, TakenForm } from './taken.tsx';

/** What stands in a sheet other than a coin page: the phone's own pages where it has them, the shared ones where a list is all it takes. */
export function OtherSheet({ page: p, at }: { page: Exclude<Any, { k: 'coin' }>; at: number }): JSX.Element {
  switch (p.k) {
    case 'deal':
      return <PhoneDeal {...p} at={at} />;
    case 'sure':
      return (
        <div className="sh-body">
          <PhoneSure draft={p.draft} said={p.said} beside={p.beside} at={at} />
        </div>
      );
    case 'leave':
      return (
        <div className="sh-body">
          <PhoneLeave at={at} />
        </div>
      );
    case 'suremoney':
      return (
        <div className="sh-body">
          <InShop is={!!p.shop}>
            <PhoneSureMoney draft={p.draft} at={at} shop={p.shop} />
          </InShop>
        </div>
      );
    case 'suresell':
      return (
        <div className="sh-body">
          <PhoneSureSell ask={p.ask} at={at} />
        </div>
      );
    case 'sell':
      return <PhoneSwap id={p.id} way="sell" at={at} alone={<SellForm id={p.id} at={at} />} />;
    case 'trade':
      return <TradeForm page={p} at={at} />;
    case 'taken':
      return <TakenForm at={at} />;
    case 'share':
      return <ShareTrade market={p.market} />;
    case 'swap':
      return (
        <PhoneSwap
          id={p.id}
          way={p.way}
          {...(p.amount ? { amount: p.amount } : {})}
          {...(p.at ? { first: p.at } : {})}
          {...(p.from ? { from: p.from } : {})}
          at={at}
        />
      );
    case 'surewallet':
      return (
        <div className="sh-body">
          <PhoneSureWallet ask={p.ask} at={at} />
        </div>
      );
    case 'fromwallet':
      return (
        <div className="sh-body">
          {p.id ? <PhoneWalletOrder id={p.id} at={at} /> : <PhoneWalletPlace />}
          <div className="sh-end" />
        </div>
      );
    case 'exit':
      return <ExitForm id={p.id} market={p.market} what={p.what} {...(p.at ? { first: p.at } : {})} at={at} />;
    case 'margin':
      return (
        <MarginForm id={p.id} market={p.market} {...(p.way ? { way: p.way } : {})} {...(p.amount ? { amount: p.amount } : {})} at={at} />
      );
    case 'close':
      return <CloseForm id={p.id} market={p.market} {...(p.share ? { share: p.share } : {})} at={at} />;
    case 'shift':
      return <ShiftForm from={p.from} to={p.to} {...(p.amount ? { amount: p.amount } : {})} at={at} />;
    case 'send':
      return (
        <SendForm
          to={p.to}
          name={p.name}
          {...(p.asset ? { asset: p.asset } : {})}
          {...(p.amount ? { amount: p.amount } : {})}
          {...(p.note ? { said: p.note } : {})}
          {...(p.from ? { leaves: p.from } : {})}
          at={at}
        />
      );
    case 'pay':
      return <PhonePay asked={p} at={at} />;
    case 'surepay':
      return (
        <div className="sh-body">
          <PhoneSurePay draft={p.draft} at={at} simulated={p.simulated} />
        </div>
      );
    case 'collect':
      return (
        <div className="sh-body">
          <PhoneCollect at={at} />
        </div>
      );
    case 'move':
      return (
        <div className="sh-body">
          <InShop is={!!p.shop}>
            <PageOf page={p} />
            <GoOnPaying id={p.id} at={at} />
          </InShop>
          <div className="sh-end" />
        </div>
      );
    case 'paid':
      return (
        <div className="sh-body">
          <PhonePaid id={p.id} at={at} />
        </div>
      );
    case 'markets':
      return (
        <div className="sh-body">
          <header>
            <Sign of="wallet" />
            <div className="title">
              <h2>Buy a coin</h2>
              <p>Pick one, then say how much</p>
            </div>
          </header>
          <MarketsList buy at={at} />
          <div className="sh-end" />
        </div>
      );
    case 'alert':
      return (
        <AlertForm
          id={p.id}
          market={p.market}
          {...(p.at ? { first: p.at } : {})}
          {...(p.since === undefined ? {} : { since: { t: p.since, step: p.step ?? '1h' } })}
          at={at}
        />
      );
    case 'add':
      return (
        <div className="sh-body">
          <AddMoney />
          <div className="sh-end" />
        </div>
      );
    case 'worth':
      return <Worth />;
    case 'account':
      return <AccountSheet act={p.act} at={at} />;
    default:
      return (
        <div className="sh-body">
          <PageOf page={p} />
          <div className="sh-end" />
        </div>
      );
  }
}

/** Everything he has. The desktop's page counts its past from a line of its own; the phone's line stands on Home, so here only the spans show. */
function Worth(): JSX.Element {
  const h = useContext(HouseIs),
    times = useMemo(() => new Times(h.plug), [h.plug]),
    mine = useMemo<House>(() => ({ ...h, times }), [h, times]);
  useEffect(() => () => times.close(), [times]);
  return (
    <HouseIs.Provider value={mine}>
      <div className="sh-body">
        <PageOf page={{ k: 'worth' }} />
        <div className="sh-end" />
      </div>
    </HouseIs.Provider>
  );
}
