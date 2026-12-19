import { useState, useSyncExternalStore } from 'react';
import {
  BalanceHero,
  Chart,
  ChipGroup,
  Figures,
  Icon,
  Key,
  MetalCard,
  MoveMoney,
  Panel,
  ActionBar,
  Receipt,
  Row,
  Rows,
  Shell,
  Sparkline,
  StatusWord,
  amountText,
  scaled,
  walk,
  type ChartPoint,
  type Place,
  type ShellLinks,
} from '../src/app/index.js';
import { ACTIVITY, DEMO, MOVERS, POSITIONS, hundredths, type Mover } from './demo.js';
import { NotFoundScreen, StatusScreen } from './tools-screens.js';

type Screen = 'home' | 'money' | 'status' | 'status-failed' | 'not-found';
type Move = 'deposit' | 'withdraw' | 'send' | 'pay';

const LINKS: ShellLinks = { home: '#/home', trade: '#/trade', money: '#/money', account: '#/account' };
const PALETTE = [
  { id: 'btc', name: 'BTC-PERP', sub: 'Bitcoin', href: '#/home' },
  { id: 'eth', name: 'ETH-PERP', sub: 'Ethereum', href: '#/home' },
  { id: 'money', name: 'Money', sub: 'Screen', href: '#/money' },
];

const subscribe = (on: () => void) => {
  window.addEventListener('hashchange', on);
  return () => window.removeEventListener('hashchange', on);
};
const SCREENS: readonly Screen[] = ['money', 'status-failed', 'status', 'not-found'];
const screenOf = (): Screen => SCREENS.find((s) => window.location.hash.startsWith(`#/${s}`)) ?? 'home';

const PLACES: Record<'wallet' | 'trading' | 'spending' | 'address', Place> = {
  wallet: { name: 'Your wallet', sub: 'USDC on the TEST network', icon: 'money', available: DEMO.wallet },
  trading: { name: 'Trading account', sub: 'Cross margin, TEST venue', icon: 'trade', available: DEMO.trading },
  spending: { name: 'Spending account', sub: 'TEST partner', icon: 'pay', available: DEMO.spending },
  address: { name: 'Another wallet', sub: 'Paste or scan an address', icon: 'send' },
};
const MOVES: Record<Move, { label: string; from: keyof typeof PLACES; to: keyof typeof PLACES; done: string; eta: string }> = {
  deposit: { label: 'Deposit', from: 'wallet', to: 'trading', done: 'Deposited to your trading account', eta: 'About a minute' },
  withdraw: { label: 'Withdraw', from: 'trading', to: 'wallet', done: 'Withdrawn to your wallet', eta: 'About a minute' },
  send: { label: 'Send', from: 'wallet', to: 'address', done: 'Sent from your wallet', eta: 'About a minute' },
  pay: { label: 'Pay yourself', from: 'trading', to: 'spending', done: 'Paid to your spending account', eta: 'Today' },
};
const KINDS = (Object.keys(MOVES) as Move[]).map((id) => ({ id, label: MOVES[id].label }));

const witaTime = () =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Makassar' }).format(Date.now());

function MoveFlow({ start, back, onClose }: { start: Move; back: string; onClose: () => void }) {
  const [kind, setKind] = useState<Move>(start);
  const [typed, setTyped] = useState('0');
  const [done, setDone] = useState<string | null>(null);
  const m = MOVES[kind];
  const amount = typed.endsWith('.') ? typed.slice(0, -1) : typed;
  const shown = `${amountText(amount, 2)} USDC`;
  const lines = [
    { label: 'Arrives', value: m.eta },
    { label: 'Network fee', value: '0.00 USDC' },
    { label: 'Network', value: 'TEST' },
  ];
  if (done !== null)
    return (
      <Receipt
        title={m.done}
        status={<StatusWord tone="done">{`Completed, ${done} WITA`}</StatusWord>}
        lines={[
          { label: 'Amount', value: shown },
          { label: 'From', value: PLACES[m.from].name },
          { label: 'To', value: PLACES[m.to].name },
          { label: 'Network fee', value: '0.00 USDC' },
          { label: 'Network', value: 'TEST' },
        ]}
        backLabel={back}
        onBack={onClose}
        onClose={onClose}
      />
    );
  return (
    <MoveMoney
      kinds={KINDS}
      kind={kind}
      onKind={setKind}
      typed={typed}
      onType={setTyped}
      quick={['100', '500', '1000']}
      from={PLACES[m.from]}
      to={PLACES[m.to]}
      lines={lines}
      currency="USDC"
      goLabel={`${m.label} ${shown}`}
      onGo={() => setDone(witaTime())}
      onClose={onClose}
    />
  );
}

const SORTS = [
  { id: 'gainers', label: 'Gainers' },
  { id: 'losers', label: 'Losers' },
  { id: 'volume', label: 'Volume' },
] as const;
type Sort = (typeof SORTS)[number]['id'];

function sorted(by: Sort): Mover[] {
  const cmp = (a: bigint, b: bigint) => (a === b ? 0 : a < b ? -1 : 1);
  const list = [...MOVERS];
  if (by === 'losers') return list.sort((a, b) => cmp(hundredths(a.change), hundredths(b.change)));
  if (by === 'volume') return list.sort((a, b) => cmp(BigInt(b.volume), BigInt(a.volume)));
  return list.sort((a, b) => cmp(hundredths(b.change), hundredths(a.change)));
}

const at1D = (i: number) => {
  const m = 9 * 60 + Math.round((i * (14 * 60 + 32 - 9 * 60)) / 155);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

function Home({ onMove }: { onMove: (m: Move) => void }) {
  const [hidden, setHidden] = useState(false);
  const [scrub, setScrub] = useState<ChartPoint | null>(null);
  const [by, setBy] = useState<Sort>('gainers');
  return (
    <>
      <BalanceHero
        label="Total value"
        value={scrub?.value ?? DEMO.total}
        currency="USDC"
        change={`▲ ${DEMO.today}`}
        changeTrend="gain"
        when={scrub?.at ?? 'today'}
        hidden={hidden}
        onToggleHidden={() => setHidden((h) => !h)}
      />
      <Chart
        label="Balance chart, TEST"
        data={{ kind: 'demo', seed: 41, count: 156, start: DEMO.start, end: DEMO.total, volatility: 0.004, at: at1D }}
        onScrub={setScrub}
      />
      <ActionBar
        actions={[
          { id: 'deposit', label: 'Deposit', icon: 'deposit', onPress: () => onMove('deposit') },
          { id: 'withdraw', label: 'Withdraw', icon: 'withdraw', onPress: () => onMove('withdraw') },
          { id: 'pay', label: 'Pay yourself', icon: 'pay', onPress: () => onMove('pay') },
          { id: 'trade', label: 'Trade', icon: 'trade', onPress: () => window.location.assign(LINKS.trade) },
        ]}
      />
      <Panel title="Positions" count={POSITIONS.length} label="Positions">
        <Rows label="Positions">
          {POSITIONS.map((p) => (
            <li key={p.market}>
              <Row
                name={p.market}
                sub={`${p.side}  ${p.size}`}
                value={p.pnl}
                trend={p.trend}
                note={p.pct}
                noteTrend={p.trend}
                href={LINKS.trade}
                masked={hidden}
              />
            </li>
          ))}
        </Rows>
      </Panel>
      <Panel
        title="What's moving"
        label="What's moving"
        tools={<ChipGroup label="Sort markets" options={SORTS} chosen={by} onChoose={setBy} />}
      >
        <Rows label="What's moving">
          {sorted(by)
            .slice(0, 5)
            .map((m) => {
              const trend = m.change.startsWith('-') ? 'loss' : 'gain';
              const end = Number(m.change) / 100 + 1;
              return (
                <li key={m.market}>
                  <Row
                    name={m.market}
                    sub={m.name}
                    trailing={
                      <Sparkline
                        chartValue={Number}
                        points={walk({ count: 40, start: 100, end: 100 * end, volatility: 0.012, seed: m.seed })}
                        trend={trend}
                      />
                    }
                    value={amountText(m.price, m.decimals)}
                    note={`${trend === 'gain' ? '▲' : '▼'} ${m.change.replace('-', '')}%`}
                    noteTrend={trend}
                    href={LINKS.trade}
                  />
                </li>
              );
            })}
        </Rows>
      </Panel>
      <Panel title="Activity" label="Activity">
        <Rows label="Activity">
          {ACTIVITY.map((a) => (
            <li key={a.what}>
              <Row
                lead={<Icon name={a.icon} small />}
                name={a.what}
                sub={a.when}
                value={a.amount}
                note={a.status}
                href="#/home"
                masked={hidden}
              />
            </li>
          ))}
        </Rows>
      </Panel>
    </>
  );
}

function Money({ onMove }: { onMove: (m: Move) => void }) {
  const [hidden, setHidden] = useState(false);
  const total = String(scaled(DEMO.wallet, 2) + scaled(DEMO.trading, 2) + scaled(DEMO.spending, 2));
  return (
    <>
      <BalanceHero
        label="Money, all three places"
        value={`${total.slice(0, -2)}.${total.slice(-2)}`}
        currency="USDC"
        hidden={hidden}
        onToggleHidden={() => setHidden((h) => !h)}
      />
      <div role="group" aria-label="Move money">
        <Key variant="lime" onClick={() => onMove('deposit')}>
          Deposit
        </Key>{' '}
        <Key variant="grey" onClick={() => onMove('withdraw')}>
          Withdraw
        </Key>
      </div>
      <MetalCard
        label="Your wallet"
        figure={amountText(DEMO.wallet, 2)}
        unit="USDC"
        corner={<StatusWord tone="done">TEST network</StatusWord>}
        foot="0x9F2c…41aB"
        hidden={hidden}
      />
      <Panel title="Trading account" label="Trading account">
        <Figures
          items={[
            { label: 'Balance', value: `${amountText(DEMO.trading, 2)} USDC` },
            { label: 'Open positions', value: String(POSITIONS.length) },
            { label: 'Margin', value: 'Cross' },
          ]}
        />
      </Panel>
      <Panel title="Spending account" label="Spending account">
        <Rows>
          <li>
            <Row
              lead={<Icon name="pay" small />}
              name="Spending account"
              sub="TEST partner"
              value={`${amountText(DEMO.spending, 2)} USDC`}
              masked={hidden}
            />
          </li>
        </Rows>
      </Panel>
    </>
  );
}

export function Screens() {
  const screen = useSyncExternalStore(subscribe, screenOf);
  const [move, setMove] = useState<Move | null>(null);
  const back = screen === 'home' ? 'Back to Home' : 'Back to Money';
  const tab = screen === 'home' || screen === 'money' ? screen : 'account';
  const title = screen === 'money' ? 'Money' : screen.startsWith('status') ? 'Status' : screen === 'not-found' ? ' ' : undefined;
  return (
    <Shell
      tab={tab}
      title={title}
      links={LINKS}
      palette={PALETTE}
      initials="T4"
      news={2}
      sheetOpen={move !== null}
      sheet={move && <MoveFlow key={move} start={move} back={back} onClose={() => setMove(null)} />}
    >
      {screen === 'home' ? (
        <Home onMove={setMove} />
      ) : screen === 'money' ? (
        <Money onMove={setMove} />
      ) : screen === 'not-found' ? (
        <NotFoundScreen address="/agents/old-grid-2" />
      ) : (
        <StatusScreen failed={screen === 'status-failed'} />
      )}
    </Shell>
  );
}
