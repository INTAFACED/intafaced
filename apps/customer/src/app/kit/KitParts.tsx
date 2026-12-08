import { useState } from 'react';
import {
  AmountField,
  AssetIcon,
  Button,
  CardStack,
  CardStackLoading,
  Checkbox,
  Field,
  Fold,
  HeroFigure,
  InfoTip,
  Menu,
  Payee,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Radio,
  Rail,
  SearchField,
  StatusNote,
  Switch,
  Text,
  ToastProvider,
  ToggleChips,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  useToast as useVoltToast,
  typeRoles,
  type DoorLink,
  type FigurePart,
  type TypeRole,
} from '@intafaced/ui/lit';
import {
  Candles,
  Dialog,
  QrCode,
  Sparkline,
  sortRows,
  Stepper,
  Table,
  TabList,
  TabPanel,
  Tabs,
  type Candle as KitCandle,
  type Column,
  type SortState,
} from '@intafaced/ui/lit/templates';
import type { OrderBook as WireBook } from '@intafaced/exchange-contract/schemas';
import { ShellIcon, type ShellIconName } from '../icons';
import { PriceChart } from '../../features/trade/screen/chart/PriceChart';
import { BookPanel } from '../../features/trade/screen/desk/OrderBook';
import type { DeskMarket } from '../../features/trade/screen/desk/market';
import type { Candle, Loadable, TickerRow } from '../../data/types';
// The chart and the book draw with the desk's own sheets, as on the trade desk.
import '../../features/trade/screen/desk/desk.css';
import '../../features/trade/screen/chart/chart.css';

/**
 * The parts of the kit /kit did not show before intafaced issue 9326: type roles, form controls, overlays, the stepper,
 * the sparkline, the computer rail, the icon set, the candle chart and the order book. Each is the shipped part with TEST
 * sample data; none of them reads a service.
 */

const ROLE_SAMPLE: Record<TypeRole, string> = {
  hero: '$12,468.50',
  figure: '3,250.00 USDT',
  title: 'Buy crypto in a few steps',
  heading: 'Recent activity',
  body: 'Bitcoin, Ether and more, paid from your USDT or USDC balance.',
  label: 'Est. total value',
  micro: 'TEST · ref 4F2A',
  pane: 'Perp account',
  caption: 'Account overview',
  readout: 'TEST · O 57,638.2 H 57,702.0',
  notice: 'No open positions',
  menu: 'Moving average',
};

export function TypeRoles() {
  return (
    <dl className="vk-type">
      {(Object.keys(typeRoles) as TypeRole[]).map((role) => (
        <div key={role} className="vk-type__row" data-role={role}>
          <dt>
            <strong>{role}</strong>
            <small>{typeRoles[role]}</small>
          </dt>
          <dd>
            <Text variant={role}>{ROLE_SAMPLE[role]}</Text>
          </dd>
        </div>
      ))}
    </dl>
  );
}

const ORDER_TABS = [
  { value: 'open', label: 'Open' },
  { value: 'filled', label: 'Filled' },
  { value: 'cancelled', label: 'Cancelled' },
];

export function Controls() {
  const [name, setName] = useState('mika');
  const [agree, setAgree] = useState(true);
  const [notify, setNotify] = useState(true);
  const [speed, setSpeed] = useState('standard');
  const [tab, setTab] = useState('open');
  const nameError = name.length < 3 ? 'Use 3 characters or more.' : undefined;
  return (
    <div className="vk-controls">
      <div className="vk-panel vk-stack">
        <Field
          label="Your handle"
          hint="Shown to people you pay."
          error={nameError}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Field label="Handle with an error" error="That handle is taken." defaultValue="ana" />
        <Field label="A field you cannot change" defaultValue="mika.tan" disabled />
      </div>
      <div className="vk-panel vk-stack">
        <Checkbox checked={agree} onCheckedChange={setAgree}>
          Remember this device
        </Checkbox>
        <Checkbox disabled>A box you cannot change</Checkbox>
        <span className="vk-inline">
          <Switch checked={notify} onChange={setNotify} label="Tell me when it arrives" />
          <span aria-hidden="true">Tell me when it arrives</span>
        </span>
        <span className="vk-inline">
          <Switch checked disabled onChange={() => {}} label="A switch you cannot change" />
          <span aria-hidden="true">A switch you cannot change</span>
        </span>
        <fieldset className="vk-stack" aria-label="Delivery speed">
          <Radio name="vk-speed" value="standard" checked={speed === 'standard'} onSelect={() => setSpeed('standard')}>
            Standard, free
          </Radio>
          <Radio name="vk-speed" value="fast" checked={speed === 'fast'} onSelect={() => setSpeed('fast')}>
            Fast, 1.00 USDT TEST
          </Radio>
        </fieldset>
      </div>
      <div className="vk-panel">
        <Tabs id="vk-orders" label="Orders" items={ORDER_TABS} value={tab} onChange={setTab} />
        <TabPanel id="vk-orders" value="open" current={tab}>
          <Text variant="body">Two open TEST orders.</Text>
        </TabPanel>
        <TabPanel id="vk-orders" value="filled" current={tab}>
          <Text variant="body">Five filled TEST orders.</Text>
        </TabPanel>
        <TabPanel id="vk-orders" value="cancelled" current={tab}>
          <Text variant="body">No cancelled orders.</Text>
        </TabPanel>
      </div>
    </div>
  );
}

const COINS = ['Bitcoin', 'Ether', 'Solana', 'Tether USD', 'USD Coin'];

export function Overlays() {
  const [review, setReview] = useState(false);
  const [query, setQuery] = useState('');
  const found = query.trim() === '' ? [] : COINS.filter((c) => c.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="lt-toolbar">
      <Menu
        label="More"
        align="start"
        testId="open-menu"
        items={[
          { key: 'copy', label: 'Copy address', onSelect: () => {} },
          { key: 'share', label: 'Share receipt', onSelect: () => {} },
          { key: 'report', label: 'Report a problem', onSelect: () => {} },
        ]}
      />
      <Tooltip>
        <TooltipTrigger render={<Button tone="quiet" data-kit="tooltip" />}>What is the fee?</TooltipTrigger>
        <TooltipContent>TEST. The network fee, shown before you confirm.</TooltipContent>
      </Tooltip>
      <Popover>
        <PopoverTrigger render={<Button data-kit="open-popover" />}>Price details</PopoverTrigger>
        <PopoverContent align="start">
          <PopoverTitle>Price details</PopoverTitle>
          <Text variant="body">TEST. 1 BTC = 65,000.00 USDT, held for 30 seconds.</Text>
        </PopoverContent>
      </Popover>
      <div className="vk-stack">
        <SearchField
          label="Search coins"
          placeholder="Search coins"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          data-kit="search"
        />
        {query.trim() === '' ? null : found.length === 0 ? (
          <Text variant="label" role="status">
            No coin by that name.
          </Text>
        ) : (
          <ul className="vk-list" aria-label="Coins found">
            {found.map((coin) => (
              <li key={coin}>{coin}</li>
            ))}
          </ul>
        )}
      </div>
      <Button tone="primary" data-kit="open-review" onClick={() => setReview(true)}>
        Review send
      </Button>
      {review ? (
        <Dialog title="Send 250.00 USDT to Mika Tan" closeLabel="Close" onClose={() => setReview(false)}>
          <dl className="vk-kv">
            <div>
              <dt>You send</dt>
              <dd>250.00 USDT</dd>
            </div>
            <div>
              <dt>Fee</dt>
              <dd>0.00 USDT</dd>
            </div>
            <div>
              <dt>Mika receives</dt>
              <dd>250.00 USDT</dd>
            </div>
          </dl>
          <Text variant="micro">TEST · nothing is sent from this page</Text>
          <div className="lt-toolbar">
            <Button tone="quiet" size="lg" onClick={() => setReview(false)}>
              Back
            </Button>
            <Button tone="primary" size="lg" onClick={() => setReview(false)}>
              Confirm and send
            </Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}

const SPARK = ['64100', '64320', '64010', '64550', '64900', '64780', '65200', '65080', '65410', '65000'];

export function StepsAndSpark() {
  return (
    <div className="lt-stack">
      <div className="vk-panel">
        <Stepper labels={['Amount', 'Review', 'Done']} current={1} />
      </div>
      <div className="vk-panel vk-row">
        <Sparkline values={SPARK} tone="up" label="TEST BTC, the last ten hours" />
        <Sparkline values={[...SPARK].reverse()} tone="down" label="TEST ETH, the last ten hours" />
      </div>
    </div>
  );
}

type ListRow = { symbol: string; last: string; change: string; spark: readonly string[] };
type ListChip = 'all' | 'gainers' | 'losers';

/** 120 TEST markets, so the list is long enough to draw only the rows on screen. */
const LIST_ROWS: readonly ListRow[] = Array.from({ length: 120 }, (_, i) => {
  const up = i % 3 !== 1;
  const base = 100 + ((i * 37) % 900);
  return {
    symbol: `TEST${String(i + 1).padStart(3, '0')}/USDT`,
    last: `${base}.${String((i * 13) % 100).padStart(2, '0')}`,
    change: `${up ? '' : '-'}${(i % 9) + 1}.${(i * 7) % 10}`,
    spark: Array.from({ length: 12 }, (_, h) => String(base + (up ? h : -h) * ((i % 5) + 1) + ((h * i) % 7))),
  };
});

const LIST_COLUMNS: readonly Column<ListRow>[] = [
  { key: 'name', label: 'Name', cell: (r) => r.symbol, sortType: 'text', sortLabel: 'Sort by Name' },
  { key: 'last', label: 'Price', cell: (r) => r.last, align: 'end', sortType: 'decimal', sortLabel: 'Sort by Price' },
  { key: 'change', label: '24h change', cell: (r) => `${r.change}%`, align: 'end', sortType: 'decimal', sortLabel: 'Sort by 24h change' },
  {
    key: 'spark',
    label: 'Last 12h',
    cell: (r) => (
      <Sparkline label={`${r.symbol}, the last twelve hours`} values={r.spark} size="row" tone={r.change.startsWith('-') ? 'down' : 'up'} />
    ),
  },
];

const LIST_SORT_VALUES = [
  { id: 'name', value: (r: ListRow) => r.symbol, sortType: 'text' as const },
  { id: 'last', value: (r: ListRow) => r.last, sortType: 'decimal' as const },
  { id: 'change', value: (r: ListRow) => r.change, sortType: 'decimal' as const },
];

/** A markets list: filter chips over a sortable table that draws only the rows near the window's view. */
export function MarketList() {
  const [chip, setChip] = useState<ListChip | null>('all');
  const [sort, setSort] = useState<SortState | null>(null);
  const shown = LIST_ROWS.filter((r) => chip !== 'gainers' || !r.change.startsWith('-')).filter(
    (r) => chip !== 'losers' || r.change.startsWith('-'),
  );
  return (
    // Inside a room frame, as in a room: the table stacks its rows by the room's own width.
    <div className="lt-room">
      <div className="vk-stack">
        <ToggleChips
          label="Filter by change"
          options={[
            { value: 'all', label: 'All' },
            { value: 'gainers', label: 'Gainers' },
            { value: 'losers', label: 'Losers' },
          ]}
          value={chip}
          onChange={setChip}
          clearable
        />
        <Table
          caption="TEST markets"
          columns={LIST_COLUMNS}
          rows={sortRows(shown, LIST_SORT_VALUES, sort)}
          rowKey={(r) => r.symbol}
          rowHref={() => '/kit'}
          rowMarks={(r) => ({ 'data-symbol': r.symbol })}
          sort={sort}
          onSort={setSort}
          empty="No TEST markets match"
          virtual={{ estimate: 56 }}
        />
      </div>
    </div>
  );
}

const RAIL_LINKS: DoorLink[] = [
  { door: 'home', label: 'Home', href: '/kit', icon: <ShellIcon name="home" /> },
  { door: 'money', label: 'Money', href: '/kit', icon: <ShellIcon name="wallet" /> },
  { door: 'trade', label: 'Trade', href: '/kit', icon: <ShellIcon name="markets" /> },
  { door: 'pay', label: 'Pay', href: '/kit', icon: <ShellIcon name="send" /> },
  { door: 'more', label: 'More', href: '/kit', icon: <ShellIcon name="grid" /> },
];

export function ComputerRail() {
  return (
    <div className="vk-rail">
      <Rail links={RAIL_LINKS} current="home" label="TEST rail" />
    </div>
  );
}

const ICONS: ShellIconName[] = [
  'home',
  'wallet',
  'activity',
  'markets',
  'spot',
  'buy',
  'convert',
  'send',
  'receive',
  'help',
  'settings',
  'grid',
  'search',
  'bell',
  'user',
  'chevron',
  'academy',
  'merchant',
  'bank',
  'margin',
  'futures',
  'options',
  'loans',
  'cards',
];

export function Icons() {
  return (
    <ul className="vk-icons">
      {ICONS.map((name) => (
        <li key={name}>
          <ShellIcon name={name} size={24} />
          <code>{name}</code>
        </li>
      ))}
    </ul>
  );
}

// Forty TEST hourly candles, made by a fixed rule so every render draws the same chart.
const START = Date.UTC(2026, 10, 20, 0, 0, 0);
const TEST_CANDLES: Candle[] = Array.from({ length: 40 }, (_, i) => {
  const base = 64000 + Math.round(900 * Math.sin(i / 5) + 25 * i);
  const open = base + ((i * 37) % 120) - 60;
  const close = base + ((i * 53) % 160) - 80;
  const high = Math.max(open, close) + 40 + ((i * 11) % 60);
  const low = Math.min(open, close) - 40 - ((i * 17) % 60);
  return {
    t: START + i * 3_600_000,
    o: open.toFixed(2),
    h: high.toFixed(2),
    l: low.toFixed(2),
    c: close.toFixed(2),
    v: (2 + ((i * 7) % 9) / 3).toFixed(4),
    filled: false,
  };
});

const CHART_LABELS = {
  buy: 'Buy',
  sell: 'Sell',
  open: 'O',
  high: 'H',
  low: 'L',
  close: 'C',
  change: 'Change',
  volume: 'Vol',
  chart: 'TEST BTC/USDT, 1 hour',
};

export function CandleChart() {
  return (
    <div className="vk-candles">
      <PriceChart
        candles={TEST_CANDLES}
        mode="candles"
        interval="1h"
        resetKey="kit"
        tickSize="0.01"
        orderLines={[]}
        fills={[]}
        timeZone="UTC"
        labels={CHART_LABELS}
      />
    </div>
  );
}

/** The kit's QR code: dark on its own light ground on the dark page, in both sizes, and its failure line. */
export function ScanCodes() {
  return (
    <div className="lt-toolbar">
      <QrCode
        value="https://example.test/pay/link/TEST-0001"
        label="Scan to open the TEST payment link"
        failed="This link is too long for a code."
      />
      <QrCode
        value="ethereum:0x000000000000000000000000000000000000dEaD@84532"
        label="Scan to send to this TEST address"
        failed="This address is too long for a code."
        size="sm"
        showValue
      />
      <QrCode value={'x'.repeat(3000)} label="Scan" failed="This TEST text is too long for a code, so none is drawn." />
    </div>
  );
}

/** The kit's own small candle chart, for a pool's or a token's page: the same TEST candles, placed by time. */
export function SmallCandles() {
  const window = { start: START / 1000, seconds: 48 * 3600, width: 3600 };
  // A quiet stretch: candles 20 to 27 are left out, so the chart shows the gap.
  const candles: KitCandle[] = TEST_CANDLES.filter((_, i) => i < 20 || i > 27).map((c) => ({
    key: String(c.t),
    at: c.t / 1000,
    open: c.o,
    high: c.h,
    low: c.l,
    close: c.c,
    title: `${new Date(c.t).toISOString().slice(11, 16)} UTC: open ${c.o}, high ${c.h}, low ${c.l}, close ${c.c}, TEST`,
    marks: { 'data-testid': 'kit-candle' },
  }));
  return (
    <div className="lt-stack">
      <Candles
        label="TEST/USDT, hourly candles over two days, TEST"
        candles={candles}
        window={window}
        empty="No trades in these two days, so there is no price to draw."
        caption="Hourly candles, TEST. The gap is eight hours with no trade."
      />
      <Candles label="TEST/USDT, hourly candles, TEST" candles={[]} empty="No trades in these two days, so there is no price to draw." />
    </div>
  );
}

const MARKET: DeskMarket = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  lotSize: '0.0001',
  minAmount: null,
  minCost: null,
  open: true,
  state: 'OPEN',
};

const level = (price: number, amount: number): [string, string] => [price.toFixed(2), amount.toFixed(4)];

export function Book() {
  // The book's age is read against now, so it is stamped when the page draws it.
  const [book] = useState<Loadable<WireBook>>(() => {
    const now = Date.now();
    return {
      status: 'ready',
      asOf: now,
      data: {
        symbol: 'BTC/USDT',
        bids: Array.from({ length: 10 }, (_, i) => level(64999.5 - i * 0.5, 0.12 + ((i * 7) % 10) / 20)),
        asks: Array.from({ length: 10 }, (_, i) => level(65000.5 + i * 0.5, 0.09 + ((i * 3) % 10) / 20)),
        timestamp: now,
        datetime: new Date(now).toISOString(),
        nonce: 1,
      },
    };
  });
  const ticker: Loadable<TickerRow> = {
    status: 'ready',
    asOf: 0,
    data: {
      symbol: 'BTC/USDT',
      last: '65000.00',
      bid: '64999.50',
      ask: '65000.50',
      open24h: null,
      high24h: null,
      low24h: null,
      change24h: null,
      changePct24h: null,
      baseVolume24h: null,
      quoteVolume24h: null,
      windowStart: null,
      source: 'server',
    },
  };
  return (
    <div className="if-desk vk-book">
      <BookPanel market={MARKET} book={book} ticker={ticker} zone="UTC" onPick={() => {}} onPickPrice={() => {}} />
    </div>
  );
}

// TEST figures, already formatted (a room gets these from packages/i18n's *ToParts formatters, from decimal strings).
const usdParts = (integer: string, fraction: string): FigurePart[] => [
  { type: 'currency', value: '$' },
  { type: 'integer', value: integer },
  { type: 'decimal', value: '.' },
  { type: 'fraction', value: fraction },
];

/**
 * The money parts the Money and Home rooms move onto (intafaced issue 9563): an asset's mark with its honest fallback,
 * the info tip, the hero figure shown, hidden and missing, the small-balances fold and the card stack. TEST figures.
 */
export function MoneyParts() {
  const [hidden, setHidden] = useState(false);
  return (
    <div className="lt-stack" data-kit="money-parts">
      <div className="lt-toolbar">
        {(['BTC', 'ETH', 'USDT', 'USDC', 'XYZ'] as const).map((a) => (
          <AssetIcon key={a} asset={a} size="lg" label={a === 'XYZ' ? 'XYZ, an asset with no artwork' : undefined} />
        ))}
        <AssetIcon asset="BTC" />
        <AssetIcon asset="BTC" size="sm" />
      </div>
      <div className="lt-toolbar">
        <HeroFigure parts={usdParts('12,468', '50')} hidden={hidden} hiddenLabel="Balance hidden" unknownLabel="Not available" test />
        <InfoTip
          label="About this number"
          text="TEST. Your cash and crypto at today's prices, in US dollars."
          side="end"
          data-testid="kit-tip"
        />
        <Button tone="quiet" size="sm" onClick={() => setHidden((h) => !h)} aria-pressed={hidden}>
          Hide balances
        </Button>
      </div>
      <div className="lt-toolbar">
        <HeroFigure parts={null} hiddenLabel="Balance hidden" unknownLabel="Not available" />
      </div>
      <Fold title="Small balances" count={3}>
        <ul className="vk-list">
          {[
            ['DOGE', '12.00 DOGE'],
            ['SHIB', '41,000 SHIB'],
            ['XYZ', '0.10 XYZ'],
          ].map(([asset, held]) => (
            <li key={asset} className="vk-list__row">
              <AssetIcon asset={asset!} />
              <span className="vk-list__name">
                <strong>{asset}</strong>
                <small>{held} · TEST</small>
              </span>
            </li>
          ))}
        </ul>
      </Fold>
      <div className="vk-object">
        <CardStack
          label="TEST holdings"
          back={{ label: 'Crypto', value: hidden ? '••••' : '$3,250.00', href: '/kit' }}
          front={{ label: 'Cash', value: hidden ? '••••' : '$9,218.50', href: '/kit' }}
        />
        <CardStackLoading />
      </div>
    </div>
  );
}

/** The parts the Pay room takes from the kit (issue 9563): the money box, the handle box, the person found, where a send
 * stands, and a confirmation toast. TEST figures and names. */
export function PayParts() {
  return (
    <ToastProvider closeLabel="Dismiss">
      <PayPartsBody />
    </ToastProvider>
  );
}

function PayPartsBody() {
  const [amount, setAmount] = useState('');
  const [handle, setHandle] = useState('mika');
  const [tab, setTab] = useState<'send' | 'receive' | 'request'>('send');
  const toast = useVoltToast();
  return (
    <div className="lt-stack" data-kit="pay-parts">
      <TabList
        label="Send or receive"
        items={[
          { value: 'send', label: 'Send' },
          { value: 'receive', label: 'Receive' },
          { value: 'request', label: 'Request' },
        ]}
        value={tab}
        onChange={setTab}
      />
      <AmountField
        label="Amount to send"
        hideLabel
        size="hero"
        precision={2}
        value={amount}
        onChange={setAmount}
        unit={
          <>
            <AssetIcon asset="USDT" size="sm" />
            USDT
          </>
        }
        available="Available 9,218.50 USDT · TEST"
        max={{ label: 'Max', onSelect: () => setAmount('9218.50') }}
        data-testid="kit-amount"
      />
      <AmountField
        label="Amount with a refusal"
        precision={2}
        value="99999"
        onChange={() => undefined}
        unit="USDT"
        error="More than your 9,218.50 USDT balance. TEST."
      />
      <Field
        label="To"
        value={handle}
        onChange={(e) => setHandle(e.target.value)}
        before="@"
        after={<Button tone="quiet">Paste</Button>}
        hint="Ask for their handle"
      />
      <div className="lt-toolbar">
        <Payee face="Mika Tan" name="Mika Tan" handle="@mika" badge="Member since Nov 2026" confirmed data-testid="kit-payee" />
        <Payee face="@ana" handle="@ana" />
      </div>
      <StatusNote title="Still confirming" actions={<Button>View activity</Button>}>
        TEST. We are waiting for the bank to confirm this send. Nothing more will be sent.
      </StatusNote>
      <StatusNote tone="warn">TEST. Held for review. We will tell you when it moves.</StatusNote>
      <StatusNote tone="error" actions={<Button tone="quiet">Try again</Button>}>
        TEST. Recent payments could not load.
      </StatusNote>
      <div className="lt-toolbar">
        <Button data-kit="show-volt-toast" onClick={() => toast.add({ title: 'Link copied', description: 'TEST.', timeout: 0 })}>
          Show a confirmation
        </Button>
      </div>
    </div>
  );
}
