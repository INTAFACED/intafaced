/** Which page stands in a column, and what it is called where you see your way. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import { Activity, ClosedList, AwayIs, LineIs, Next, OrderIs, Told } from './lists.tsx';
import { Everything, MoveIs, NAME, People, PlaceIs } from './money.tsx';
import { Trades } from './mine.tsx';
import { later } from './later.tsx';
import { MonthsPage } from './months.tsx';
import { Sold } from './sell.tsx';
import { Taxes } from './taxes.tsx';
import { Done, Lost } from './sure.tsx';
import { baseOf, known, type Page } from './trail.ts';

const MorningIs = later<{ said: string }>(() => import('./morning-is.tsx').then((m) => m.MorningIs)),
  ChecklistPage = later(() => import('./checklist-edit.tsx').then((m) => m.ChecklistPage));

export function PageOf({ page: p }: { page: Page }): JSX.Element {
  switch (p.k) {
    case 'worth':
      return <Everything />;
    case 'trades':
      return <Trades />;
    case 'place':
      return <PlaceIs where={p.where} />;
    case 'next':
      return <Next />;
    case 'closed':
      return <ClosedList selection={p.selection} />;
    case 'away':
      return <AwayIs />;
    case 'activity':
      return <Activity />;
    case 'taxes':
      return <Taxes />;
    case 'months':
      return <MonthsPage />;
    case 'order':
      return <OrderIs id={p.id} />;
    case 'move':
      return <MoveIs key={p.id} id={p.id} />;
    case 'line':
      return <LineIs id={p.id} />;
    case 'morning':
      return <MorningIs said={p.said} />;
    case 'checklist':
      return <ChecklistPage />;
    case 'told':
      return <Told {...p} />;
    case 'lost':
      return <Lost {...p} />;
    case 'people':
      return <People {...p} />;
    case 'sold':
      return <Sold {...p} />;
    case 'done':
      return <Done {...p} />;
    // The Mac and the phone each draw these themselves, or never open them here.
    case 'home':
    case 'month':
    case 'money':
    case 'markets':
    case 'find':
    case 'coin':
    case 'swap':
    case 'trade':
    case 'exit':
    case 'alert':
    case 'deal':
    case 'margin':
    case 'account':
    case 'taken':
    case 'share':
    case 'add':
    case 'send':
    case 'shift':
    case 'leave':
    case 'sure':
    case 'suremoney':
    case 'suresell':
    case 'pay':
    case 'surepay':
    case 'paid':
    case 'collect':
    case 'surewallet':
    case 'fromwallet':
      return <></>;
  }
}
export function titleOf(plug: Plug, p: Page): string {
  const name = (id: string): string => known(plug.daily?.asset(id).read())?.name ?? id;
  switch (p.k) {
    case 'home':
      return 'Home';
    case 'worth':
      return 'Everything';
    case 'trades':
      return 'Your trades';
    case 'month':
      return 'Last 30 days';
    case 'money':
      return 'Money';
    case 'taxes':
      return 'Tax reports';
    case 'months':
      return 'Month by month';
    case 'place':
      return NAME[p.where];
    case 'next':
      return 'Upcoming';
    case 'closed':
      return 'Closed trades';
    case 'away':
      return 'Since you left';
    case 'activity':
      return 'Activity';
    case 'markets':
      return p.buy ? 'Buy a coin' : 'Markets';
    case 'find':
      return 'Search';
    case 'coin':
      return name(p.id);
    case 'order':
      return 'Order';
    case 'move':
      return 'The move';
    case 'line':
      return 'What happened';
    case 'swap':
      return `${p.way === 'buy' ? 'Buy' : 'Sell'} ${p.id}`;
    case 'trade':
      return `${p.side === 'long' ? 'Long' : 'Short'} ${p.id}`;
    case 'taken':
      return 'A trade for you';
    case 'share':
      return 'Share a trade';
    case 'exit':
      return `${name(p.id)} ${p.what}`;
    case 'margin':
      return `Margin of ${name(p.id)}`;
    case 'alert':
      return 'Alert';
    case 'morning':
      return 'Your morning';
    case 'checklist':
      return 'Checklist';
    case 'told':
      return 'Done';
    case 'lost':
      return 'Your order';
    case 'deal':
      return `${baseOf(plug, p.market)} trade`;
    case 'account':
      return 'Your account';
    case 'add':
      return 'Add money';
    case 'people':
      return 'Send';
    case 'send':
      return p.name ?? 'Address';
    case 'pay':
      return p.way === 'split' ? 'Split a bill' : p.way === 'ask' ? 'Ask for money' : 'Pay';
    case 'paid':
      return 'Between you';
    case 'collect':
      return known(plug.pay?.came.read())?.item?.way === 'out' ? 'Your link' : 'For you';
    case 'shift':
      return p.to === 'wallet' ? 'Withdraw' : 'Move';
    case 'leave':
      return 'Walk away';
    case 'sure':
    case 'suremoney':
    case 'suresell':
    case 'surepay':
    case 'surewallet':
      return 'Review';
    case 'fromwallet':
      return p.id ? 'Order' : 'From your wallet';
    case 'sold':
    case 'done':
      return 'Done';
  }
}
