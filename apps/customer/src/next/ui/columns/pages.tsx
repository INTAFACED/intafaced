/** Which page stands in a column, and what it is called where you see your way. */
import type { JSX } from 'react';
import type { Plug } from '../../plug.ts';
import { Alarm, Exit, Swap, Trade } from './act.tsx';
import { Coin } from './coin.tsx';
import { Home } from './home.tsx';
import { Activity, AwayIs, Find, LineIs, Markets, Next, OrderIs, Told } from './lists.tsx';
import { Add, Everything, MoveIs, NAME, People, PlaceIs, Send, Shift } from './money.tsx';
import { Money, Month, Trades } from './mine.tsx';
import { Sold, SureSell } from './sell.tsx';
import { Done, Lost, Sure, SureMoney } from './sure.tsx';
import { baseOf, known, type Page } from './trail.ts';

export function PageOf({ page: p }: { page: Page }): JSX.Element {
  switch (p.k) {
    case 'home':
      return <Home />;
    case 'worth':
      return <Everything />;
    case 'trades':
      return <Trades />;
    case 'month':
      return <Month />;
    case 'money':
      return <Money />;
    case 'place':
      return <PlaceIs where={p.where} />;
    case 'next':
      return <Next />;
    case 'away':
      return <AwayIs />;
    case 'activity':
      return <Activity />;
    case 'markets':
      return <Markets {...(p.buy ? { buy: true } : {})} />;
    case 'find':
      return <Find />;
    case 'coin':
      return <Coin id={p.id} />;
    case 'order':
      return <OrderIs id={p.id} />;
    case 'move':
      return <MoveIs id={p.id} />;
    case 'line':
      return <LineIs id={p.id} />;
    case 'swap':
      return <Swap {...p} />;
    case 'trade':
      return <Trade {...p} />;
    case 'exit':
      return <Exit {...p} />;
    case 'alert':
      return <Alarm {...p} />;
    case 'told':
      return <Told {...p} />;
    case 'lost':
      return <Lost {...p} />;
    // The Mac and the phone each draw these themselves.
    case 'deal':
    case 'margin':
    case 'account':
    case 'taken':
    case 'share':
      return <></>;
    case 'add':
      return <Add />;
    case 'people':
      return <People {...p} />;
    case 'send':
      return <Send {...p} />;
    case 'shift':
      return <Shift {...p} />;
    case 'sure':
      return <Sure draft={p.draft} />;
    case 'suremoney':
      return <SureMoney draft={p.draft} />;
    case 'suresell':
      return <SureSell ask={p.ask} />;
    case 'sold':
      return <Sold {...p} />;
    case 'done':
      return <Done {...p} />;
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
    case 'place':
      return NAME[p.where];
    case 'next':
      return 'What comes next';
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
    case 'shift':
      return p.to === 'wallet' ? 'Withdraw' : 'Move';
    case 'sure':
    case 'suremoney':
    case 'suresell':
      return 'Review';
    case 'sold':
    case 'done':
      return 'Done';
  }
}
