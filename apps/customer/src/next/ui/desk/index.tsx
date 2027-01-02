import { flushSync } from 'react-dom';
import { beside } from '../../base/windows';
// A replay brings the desk directly, without the page change in Front.
import '../../desk-way';
import { ticketChoice, visibleTickets, type TicketChoice } from './ticket-target';
import { MovingStop } from './parts/StopKeys';
import type { RowHold } from './parts/RowExit';
// The line at the last trade is where you can try a different future and see what it would cost you.
import { deskOf } from './one-click-send';
import { recordOf, sharedAtStart, useCame } from './parts/shared-link';
import { useMeant } from './asked';
import { useSuggestion } from '../../base/command/use-suggestion.ts';
import { Accounts, AccountGlance } from './parts/public-accounts';
import { ActivityNotice } from './parts/ActivityNotice';
import { useNoticeAccount } from '../columns/left';
import { isSent, sentOf } from '../sent/sent.ts';
import { Late as OneClickHere } from './one-click';
import { keepsHere } from './parts/Keep';
import { TARGETS } from './parts/Targets';
import { waitsHere } from './waits';
import { timedHere } from '../columns/spread';
import { useWentOn } from '../../base/go-on';
import { staysFor } from '../../base/renews';
import { bringWayOut } from '../../base/way-out';
import { toldOf } from './told';
import { heldOf, TicketLink, useLink } from './Link';
import { useAcceptedMargins } from './margins';
import { later } from '../columns/later.tsx';
import { ShutWallet, useShut } from '../columns/shut.tsx';
import { Simulated } from '../columns/simulated.tsx';
import {
  createElement,
  memo,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { Draft, Live, Looking, Plug } from '../../plug';
import {
  mostTraded,
  price as priced,
  base,
  Buffered,
  called,
  cash,
  gets,
  Cash,
  clock,
  DeskEvents,
  DeskEntrance,
  Engine,
  Icon,
  inTrading,
  Pair,
  Shell,
  State,
  Tool,
  useAccountScope,
  useFeed,
  useMarket,
  useOnline,
  usePlug,
  useQuote,
  useShell,
  useStored,
  val,
  type DeskEventState,
  type DeskOptions,
  type Intent,
  type Page,
  type Compared,
  type Place,
  type Popup,
} from './core';
import { useWatchSession, type WatchSession } from './parts/watch-session';
import { searchChart, chartInFocus } from './chart-focus';
import { DeskKeys } from './DeskKeys';
import { useKeyOf } from './key-of';
import { Bench, Bolder, Desk } from './boxes/Boxes';
import { Inside as BoxMenus } from './boxes/BoxMenu';
import { Menus as ChartMenus } from './chart/Chart';
import { ChartPreview } from './ChartPreview';
import { Rooms } from './boxes/Rooms';
import { DeskBar } from './boxes/DeskBar';
import type { KeysAsk } from './boxes/order-ask';
import { GuestDoor, useVisits } from './parts/TakeOver';
import { Flow } from './parts/Book';
import { Watch } from './parts/Markets';
import { Card, Window } from './card';
import { AGAIN, useLook, useDeskReader } from './look-up';
import { Pulse } from './after';
import { finish, useFinish, type FinishId } from './look/finish';
import mark from './mark.svg';
import { LeftToday } from './LeftToday';
import { usePast } from './past/now.ts';
import { PastSwitch } from './past/Switch.tsx';
import { useRecorded } from './recorded/now';
import { Times } from './recorded/Times';
import { recordedOn } from '../../base/recorded';
import { useOverdue } from './overdue';
import { ticketDraft } from './waits/typed';
import { DraftKeeper, makeDrafts } from './drafts';
import './desk.css';
import './search.css';
import './after/after.css';
import './look/finish.css';
import { wholeMissingSays, wholeOf } from '../../base/aside';
import { accountWord, lookOnlyWords } from '../../base/borrowed';
import { dollars } from '../../base/dollars';
import type { ProductProps, Room } from '../../base/house';
import { useFrozen } from '../../base/frozen';
import { chosenName } from '../../base/named';
import { Mark } from '../you/bits.tsx';
import { usePress } from '../../base/press';
import { useShutBehind } from '../../base/shut';
import { pageSize, sharpOf } from '../../base/size';
import { clockTime, dayDate } from '../../base/shared';
import { prices, TRADES_LATE, usePrices, useUnsure } from '../../base/prices';
import { HandsContext, type Hands } from './parts';
import { cap, keys } from '../../base/keys';
import { Feedback } from '../../base/feedback';
import { DeskEntry, DeskSeat, DeskSize, isSearchKey, type SearchSelection } from '../../base/desk-entry';

function modalLater<P extends object>(load: () => Promise<ComponentType<P>>) {
  return later<{ shut: () => void; props: P }>(
    () =>
      load().then((Comp) => {
        function ModalProxy({ props }: { shut: () => void; props: P }) {
          return <Comp {...props} />;
        }
        return ModalProxy;
      }),
    (p) => p.shut,
  );
}
const ReviewModal = later<ComponentProps<typeof import('./Review').Review>>(
  () => import('./Review').then((m) => m.Review),
  (p) => p.close,
);
const SentReceiptModal = later<ComponentProps<typeof import('./Review').SentReceipt>>(
  () => import('./Review').then((m) => m.SentReceipt),
  (p) => p.close,
);
/** What became of the orders just sent: fetched as soon as the desk stands. Until it is here every receipt opens in full. */
const SentAtFoot = later<object>(() => import('./SentLine').then((m) => m.SentLine));
function SentFoot() {
  const It = SentAtFoot.useWay(true).is;
  return It && <It />;
}
const GoOnModal = later<ComponentProps<typeof import('./Review').GoOn>>(
  () => import('./Review').then((m) => m.GoOn),
  (p) => p.close,
);
const PastReceiptModal = later<ComponentProps<typeof import('./Review').PastReceipt>>(
  () => import('./Review').then((m) => m.PastReceipt),
  (p) => p.close,
);
const EditModal = modalLater<ComponentProps<typeof import('./Review').Edit>>(() => import('./Review').then((m) => m.Edit));
const EditMarginModal = modalLater<ComponentProps<typeof import('./Review').EditMargin>>(() =>
  import('./Review').then((m) => m.EditMargin),
);
const PriceFromModal = modalLater<ComponentProps<typeof import('./PriceFrom').PriceFrom>>(() =>
  import('./PriceFrom').then((m) => m.PriceFrom),
);
const RiskModal = modalLater<Record<string, never>>(() => import('./Review').then((m) => m.Risk));
const LeaveModal = modalLater<Record<string, never>>(() => import('./Leave').then((m) => m.WalkAway));
const SettingsModal = modalLater<Record<string, never>>(() => import('./Settings').then((m) => m.Settings));
const ShortcutsModal = modalLater<{ guide: boolean }>(() => import('./Workspace').then((m) => m.Shortcuts));
const MorningModal = modalLater<ComponentProps<typeof import('./Morning').Morning>>(() => import('./Morning').then((m) => m.Morning));
const NO_PROPS = {};
const OneClickModal = modalLater(() => import('./one-click-go').then((m) => m.OneClickAsk));
const SlippageModal = modalLater(() => import('./slippage').then((m) => m.SlippageCard));
const CommandsModal = modalLater<ComponentProps<typeof import('./Commands').Commands>>(() => import('./Commands').then((m) => m.Commands));
/** The search is a field from the key press on. Until its files are here it only takes the letters, and hands them over. */
function DeskSearch({ opened, ...props }: Omit<ComponentProps<typeof SearchModal>, 'alerts'> & { opened: boolean }) {
  const { observer, alerts } = useWatchSession();
  return (
    <>
      {observer}
      {opened && <SearchModal {...props} alerts={alerts} />}
    </>
  );
}
function SearchModal({
  alerts,
  shut,
  first,
  reader,
  chart,
}: {
  alerts: WatchSession;
  chart: ReturnType<typeof searchChart>;
  shut: () => void;
  first: string;
  reader: ReturnType<typeof useDeskReader>;
}) {
  const way = CommandsModal.useWay(true),
    [startedWaiting] = useState(!way.is),
    dismiss = useRef<(() => void) | null>(null),
    entry = useContext(DeskEntry),
    [words, type] = useState(first),
    [meant, mean] = useState(first),
    field = useRef<HTMLInputElement>(null),
    opening = useRef<{ text: string; at: SearchSelection } | null>(null);
  // Read the actual selection as the temporary search field leaves. It may have moved since the last letter.
  const waiting = useCallback((el: HTMLInputElement | null) => {
    const last = field.current;
    if (last && last.selectionStart !== null && last.selectionEnd !== null)
      opening.current = { text: last.value, at: [last.selectionStart, last.selectionEnd, last.selectionDirection ?? 'none'] };
    field.current = el;
  }, []);
  if (first !== meant) {
    mean(first);
    type(first);
  }
  // Before the next key, hand over the selection along with the text, even if the final field is here already.
  useLayoutEffect(() => {
    if (!entry?.searching()) return;
    if (entry.pasted()) reader.pasted.current = true;
    const [from, to, direction = 'none'] = entry.selection(),
      held = entry.words();
    if (!held) return;
    const el = field.current,
      prefix = el?.value ?? (first === AGAIN ? '' : first),
      text = prefix + held,
      at: SearchSelection = [prefix.length + from, prefix.length + to, direction];
    if (el) {
      el.value = text;
      el.setSelectionRange(...at);
    } else opening.current = { text, at };
    type(text);
  }, [entry, first, reader]);
  if (way.is) {
    const props = { initial: words, opening, chart, alerts, ...reader };
    if (!startedWaiting) return createElement(way.is, { shut, props });
    // Keep the native dialog (and the lock on the desk) across the handoff. Only its contents change.
    return (
      <Window title="Search" kind="ink" close={() => (dismiss.current ?? shut)()}>
        {createElement(way.is, { shut, props: { ...props, dismiss } })}
      </Window>
    );
  }
  return (
    <Window title="Search" kind="ink" close={shut}>
      <div className="cmdPanel">
        <div className="inksearch">
          <Icon name="search" size={18} />
          <input
            ref={waiting}
            role="combobox"
            aria-label="Search, trade or do anything"
            aria-expanded={false}
            autoComplete="off"
            spellCheck={false}
            value={words === AGAIN ? '' : words}
            onChange={(e) => type(e.target.value)}
            // What comes out of a chat is read as one idea, also when it came before the search itself.
            onPaste={() => void (reader.pasted.current = true)}
          />
          <button onClick={shut} aria-label="Close search">
            <kbd>Esc</kbd>
          </button>
        </div>
        <div className="scroll inkbody">
          <div className="pending" role={way.failed ? 'alert' : 'status'}>
            {way.failed ? 'The search didn’t load. ' : 'Opening…'}
            {way.failed && <button onClick={way.again}>Try again</button>}
          </div>
        </div>
      </div>
      {/* It stands beside the chart from its first frame, where the search will stand. */}
      <ChartPreview />
    </Window>
  );
}
/** All that closes, turns, cancels and protects here, loaded before anybody presses (`base/way-out.ts`). */
const WAY_OUT = [
  ReviewModal.prefetch,
  LeaveModal.prefetch,
  PastReceiptModal.prefetch,
  EditModal.prefetch,
  EditMarginModal.prefetch,
  PriceFromModal.prefetch,
  OneClickModal.prefetch,
  OneClickHere.prefetch,
  CommandsModal.prefetch,
  ChartMenus.prefetch,
  keepsHere,
  ...TARGETS,
  timedHere,
  waitsHere,
  SentAtFoot.prefetch,
];
const ShareModal = modalLater<ComponentProps<typeof import('./parts/Shared').Share>>(() => import('./parts/Shared').then((m) => m.Share));
const SharedTradeModal = modalLater<ComponentProps<typeof import('./parts/Shared').SharedTrade>>(() =>
  import('./parts/Shared').then((m) => m.SharedTrade),
);
const RealTradesModal = modalLater<ComponentProps<typeof import('./parts/RealTrades').RealTrades>>(() =>
  import('./parts/RealTrades').then((m) => m.RealTrades),
);
const ListsModal = modalLater<ComponentProps<typeof import('./parts/Lists').Lists>>(() => import('./parts/Lists').then((m) => m.Lists));
const useSize = () => useSyncExternalStore(pageSize.watch, pageSize.read);
function AccountBox() {
  const p = usePlug(),
    s = useFeed(p.account),
    a = val(s),
    lies = a && inTrading(a),
    { go, popup, connected, out } = useShell(),
    name = val(useFeed(p.who))?.name,
    visits = useVisits(),
    keyOf = useKeyOf(),
    shut = useShut(p);
  const { look, busy, message } = useLook(),
    [address, type] = useState('');
  return (
    <Card title={p.borrowed ? accountWord(p.borrowed.address) : 'Trading account'}>
      {visits ? (
        <GuestDoor says="No account open. Prices, charts and books here are live." />
      ) : (
        <>
          {shut && <ShutWallet next={shut} press="" />}
          {(a || !shut) && (
            <Buffered of={s}>
              {a && (
                <>
                  <h2>{lies!.all === null ? '…' : cash(lies!.all)}</h2>
                  <Simulated plug={p} as="small" />
                  {lies!.parts.map(({ name, of, cents }) => (
                    <Pair key={name} name={name}>
                      <Cash of={of} says={cents} />
                    </Pair>
                  ))}
                  <Pair name="Available">{gets(wholeOf(a).free)}</Pair>
                  <Pair name="Margin used">{cash(wholeOf(a).marginUsed)}</Pair>
                  <Pair name="Unrealized PnL">{cash(a.openProfit, true)}</Pair>
                  {!a.unread?.includes('withdrawable') && <Pair name="Withdrawable">{gets(a.withdrawable)}</Pair>}
                  {wholeMissingSays(a, cash) && <p className="warn">{wholeMissingSays(a, cash)}</p>}
                </>
              )}
            </Buffered>
          )}
        </>
      )}
      {p.mode === 'watching' && p.glance && <AccountGlance feed={p.glance} />}
      {p.mode !== 'watching' && connected && !visits && (
        <>
          <button className="primary" onClick={() => go('money')}>
            Money and activity
          </button>
          <div className="moneyLines">
            <button className="spread" title={'Withdraw' + keyOf('Withdraw')} onClick={() => go('money', undefined, 'withdraw')}>
              Withdraw
              <Icon name="arrow" size={13} />
            </button>
            <button className="spread" title={'Send' + keyOf('Send')} onClick={() => go('money', undefined, 'send')}>
              Send
              <Icon name="arrow" size={13} />
            </button>
          </div>
        </>
      )}
      <button onClick={() => popup('risk')}>What can hurt me?</button>
      {p.real && !p.borrowed && (
        <button className="spread" onClick={() => popup('real')}>
          What my real trades made and lost
          <Icon name="arrow" size={13} />
        </button>
      )}
      {p.look && !p.borrowed && (
        <div className="facts publicAccounts">
          <b>Public positions · View only</b>
          <form
            className="field"
            onSubmit={(e) => {
              e.preventDefault();
              if (address.trim()) void look(address.trim());
            }}
          >
            <input
              placeholder="Public address"
              aria-label="Public address"
              autoComplete="off"
              spellCheck={false}
              value={address}
              onChange={(e) => type(e.target.value)}
            />
            <button disabled={!address.trim() || busy}>View</button>
          </form>
          {p.toWatch ? (
            <Accounts feed={p.toWatch} examples={p.examples ?? []} busy={busy} look={look} />
          ) : (
            p.examples?.map((e) => (
              <button className="spread" key={e.name} disabled={busy} onClick={() => void look(e.address)}>
                {e.name}
                <Icon name="arrow" size={13} />
              </button>
            ))
          )}
          {busy && <span role="status">Loading account…</span>}
          {message && (
            <p role="alert" className="warn">
              {message}
            </p>
          )}
          {p.mode === 'watching' && (
            <button className="minor" onClick={() => void look(null)}>
              Leave view
            </button>
          )}
        </div>
      )}
      {out && (
        <div className="facts">
          <div className="spread">
            {chosenName(name) ?? 'Your account'}
            <button className="signOut" onClick={out}>
              Sign out
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}
const NOWHERE = { is: 'loading' } as const,
  NOBODY: Live<Looking | null> = { read: () => NOWHERE, watch: () => () => {} };
function Mode() {
  const p = usePlug(),
    s = useFeed(p.who),
    { look, message } = useLook(),
    whose = val(useFeed(p.looking ?? NOBODY))?.address;
  return p.mode === 'watching' ? (
    <button onClick={() => void look(null)} title={whose}>
      {message || (
        <>
          View only
          {whose && (
            <b>
              {' '}
              {whose.slice(0, 6)}…{whose.slice(-4)}
            </b>
          )}{' '}
          · Leave view
        </>
      )}
    </button>
  ) : (
    s.is !== 'known' && (
      <span className="mode">
        <i className="dot" />
        <State of={s} />
      </span>
    )
  );
}
const LookOnly = later<object>(() => import('./parts/LookOnly').then((m) => m.LookOnly));
/** Whose account this is, when it is a borrowed one. Until that line is here it says "View only" and leads out all the same. */
function Whose() {
  const way = LookOnly.useWay(true);
  return way.is ? createElement(way.is) : <Mode />;
}
/** Something happened that they haven't read: a dot at the way to it. One that can't wait is told apart by its shape and its words too. */
function NewHere({ inbox }: { inbox: NonNullable<Plug['daily']>['inbox'] }) {
  const box = val(useFeed(inbox));
  if (!box?.unread) return null;
  const urgent = box.list.some((m) => !m.read && m.weight === 'urgent'),
    words = `${box.unread} new${urgent ? ', one can’t wait' : ''}`;
  return <i id="desk-new" className={urgent ? 'newHere urgent' : 'newHere'} role="img" aria-label={words} title={words} />;
}
/** While it is frozen the desk says so at their name too, as every other room does. */
function FrozenHere() {
  const { go } = useShell();
  return useFrozen(usePlug()) ? (
    <button className="frozenHere" aria-label="Frozen, open your account" onClick={() => go('account')}>
      <Mark of="cold" />
      Frozen
    </button>
  ) : null;
}
function Top() {
  const { go, popup, connected } = useShell(),
    { drop, ...presses } = usePress(() => go('home'));
  const p = usePlug(),
    who = val(useFeed(p.who)),
    own = p.person ? 'Account' : 'Home',
    asked = useSuggestion(p),
    /* a replay is over: nothing there needs them now */ asks = p.replayAt === undefined ? asked : null,
    /* a replay has its own way Home above the desk */ says = connected && p.replayAt === undefined,
    recorded = useRecorded(),
    past = usePast();
  return (
    <header className="topbar">
      <button
        className={says ? 'brand named' : 'brand tip'}
        aria-label="Home"
        data-goes="home"
        {...presses}
        onPointerLeave={drop}
        onPointerCancel={drop}
      >
        <img src={mark} alt="" />
        {says ? 'Home' : <span role="tooltip">Home</span>}
      </button>
      <nav>{recorded ? <recorded.Bar now={recorded} /> : past ? <past.Bar now={past} /> : <DeskBar />}</nav>
      <button
        className="search"
        aria-label="Search"
        data-goes="search"
        onMouseDown={(e) => {
          if (chartInFocus()) e.preventDefault();
        }}
        onClick={() => popup('search')}
      >
        <Icon name="search" size={13} />
        <span>{asks ?? 'Search'}</span>
        <kbd>{cap('mod')}</kbd>
        <kbd>K</kbd>
      </button>
      <div className="status">
        <Feedback />
        {p.borrowed ? <Whose /> : <Mode />}
        {/* The words beside it say whose account this is. */}
        <button
          aria-label={p.borrowed ? 'Account details' : 'Trading account'}
          data-goes="trading account"
          onClick={() => popup('account')}
        >
          <Icon name="money" size={13} />
          <span className="accountName">{p.borrowed ? 'Details' : 'Trading account'}</span>
          <Icon name="down" size={12} />
        </button>
        <Tool name="settings" label="Desk settings" click={() => popup('settings')} />
        {p.mode === 'watching' && !(p.borrowed && who?.as === 'visitor') ? null : who?.as === 'visitor' ? (
          <button onClick={() => go('door')}>Sign in</button>
        ) : (
          <>
            <FrozenHere />
            <button
              className="avatar tip"
              aria-label={own}
              aria-describedby="desk-new"
              data-goes="account"
              onClick={() => go(p.person ? 'account' : 'home')}
            >
              {chosenName(who?.name)?.slice(0, 2).toUpperCase() ?? 'Me'}
              <span role="tooltip">{own}</span>
              {p.daily ? <NewHere inbox={p.daily.inbox} /> : null}
            </button>
          </>
        )}
      </div>
    </header>
  );
}
function FlowBox() {
  const m = useMarket(useShell().market);
  return (
    <Card title="Market activity">
      {m && (
        <div className="flowBox">
          <Flow m={m} wide={false} />
        </div>
      )}
    </Card>
  );
}
/** Words that come and go in the room of others, so that nothing beside them moves. */
const InRoomOf = ({ word, children }: { word: string; children: string }) => (
  <span className="inRoom">
    <span aria-hidden>{word}</span>
    <span>{children}</span>
  </span>
);
function Footer() {
  const { market, popup, compared, recompare } = useShell(),
    p = usePlug(),
    online = useOnline(),
    q = useQuote(market),
    s = useFeed(p.holds);
  const waits = useOverdue(val(s)),
    // Desk only displays trading state: never wait on wallet chains, Spending, or indexer passages to call prices live.
    told = usePrices(
      q,
      useUnsure({ who: p.who, account: p.account, positions: p.positions, orders: p.orders }),
      val(q)?.tradesOf !== undefined,
    ),
    live = useFeed(p.markets).is === 'known',
    foot = useRef<HTMLElement>(null),
    recorded = useRecorded();
  useLayoutEffect(() => {
    foot.current?.closest('.summit')?.toggleAttribute('data-asleep', !live);
  }, [live]);
  return (
    <footer ref={foot} className={'foot ' + (recorded ? 'waking' : told.live ? '' : told.quiet ? 'waking' : 'old')}>
      <span role="status">
        <i className="dot" />
        <span className="sayAll">
          {p.replayAt === undefined ? (
            told.say === TRADES_LATE ? (
              <InRoomOf word={prices.word}>{told.say}</InRoomOf>
            ) : (
              told.say
            )
          ) : (
            `${recorded ? 'Recorded prices' : 'Replay'} · ${dayDate(p.replayAt, 'device')}, ${clockTime(p.replayAt, 'device')}`
          )}
        </span>
        <span className="sayShort">
          {p.replayAt !== undefined ? (recorded ? 'Recorded prices' : 'Replay') : online ? 'Reconnecting…' : 'Offline'}
        </span>
      </span>
      {p.mode === 'watching' && !p.borrowed && <span>View only</span>}
      <LeftToday />
      {waits.length > 1 ? (
        <span className="warn">Finding out what happened to {waits.length} orders.</span>
      ) : (
        waits.map((h) => (
          <span className="warn" key={h.market} title={dollars(h.words)}>
            {base(h.market)} · sent at {clock(h.since)}, waiting for the exchange. Don't send it again.
          </span>
        ))
      )}
      <i className="grow" />
      {p.mode !== 'watching' && p.replayAt === undefined && <SentFoot />}
      {compared && (
        <button data-goes="comparison" onClick={recompare}>
          Back to {compared.names} <kbd>Esc</kbd>
        </button>
      )}
      <button data-goes="watch" onClick={() => popup('watch')}>
        ↑ ↓ Markets
      </button>
      <button
        data-goes="search"
        onMouseDown={(e) => {
          if (chartInFocus()) e.preventDefault();
        }}
        onClick={() => popup('search')}
      >
        {keys('mod K')} Search
      </button>
      <DeskKeys />
      <button aria-label="Desk keys" onFocus={ShortcutsModal.near} onPointerEnter={ShortcutsModal.near} onClick={() => popup('keyGuide')}>
        ?
      </button>
      <button data-goes="risk" onClick={() => popup('risk')}>
        What can hurt me?
      </button>
    </footer>
  );
}
type Dialog = Popup | { draft: Draft; hold?: RowHold };
/** Joins the shell's own actions into the one pair of hands that chart, book and boxes know. */
function WithHands({ children }: { children: ReactNode }) {
  const shell = useShell(),
    link = useLink(),
    now = useRef(shell);
  now.current = shell;
  const hands = useMemo<Hands>(() => {
    return {
      press: (market, price, side, breaks) => {
        const stop = !side && link.stops.get(market);
        if (stop) stop(price);
        else now.current.at(price, market, side, breaks);
      },
      picks: (market) => link.stops.has(market),
      review: (draft) => now.current.review(draft),
      open: (what) => now.current.popup({ edit: what }),
      find: (words) => now.current.popup('search', words),
      held: heldOf(link),
    };
  }, [link]);
  useEffect(() => {
    const take = () => ticketDraft.set(link.read()?.draft ?? null);
    take();
    const off = link.watch(take);
    return () => {
      off();
      ticketDraft.set(null);
    };
  }, [link]);
  return <HandsContext.Provider value={hands}>{children}</HandsContext.Provider>;
}
const resized = (f: () => void) => {
  window.addEventListener('resize', f);
  return () => window.removeEventListener('resize', f);
};
/**
 * How many real pixels one of ours has: it changes with the size of the desk and with the monitor. The page takes the size of Home while the desk still
 * stands, and a desk that is built behind Home has never had its own. Asked of the page, all of it was drawn for a size nobody sees it at, and once more
 * at every way in.
 */
const useSharp = () => {
  const size = useContext(DeskSize);
  return useSyncExternalStore(resized, () => (size === null ? sharpOf() : (devicePixelRatio || 1) * size));
};
type TicketQuestion = NonNullable<DeskEventState['limit']> | Intent;
/** The press that chose a result may still be down. Held Enter belongs to Search, never to the order it returns to. */
const heldEnter = (e: KeyboardEvent) => {
  if (e.repeat && e.key === 'Enter') e.preventDefault();
};
/** The way back to a field of the ticket, or null where nobody was writing. */
function ticketOpener(on: Element | null) {
  if (!(on instanceof HTMLInputElement) || on.readOnly || on.selectionStart === null || on.selectionEnd === null) return null;
  const ticket = on.closest<HTMLElement>('.summit .workArea .ticket'),
    label = on.closest<HTMLElement>('[data-label]')?.dataset.label,
    market = ticket?.dataset.market;
  if (!ticket || !market || !label) return null;
  const { value, selectionStart, selectionEnd, selectionDirection } = on;
  return () => {
    if (
      !document.contains(on) ||
      !ticket.contains(on) ||
      ticket.dataset.market !== market ||
      on.closest<HTMLElement>('[data-label]')?.dataset.label !== label
    )
      return;
    if (on.value !== value || on.readOnly || on.disabled || on.closest('[hidden],[inert],[data-shut]')) return;
    on.focus({ preventScroll: true });
    if (document.activeElement !== on) return;
    on.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? 'none');
    on.addEventListener('keydown', heldEnter);
  };
}
function purpose(intent: Intent) {
  if (intent.example) return 'for the example order';
  if (intent.action === 'Focus size') return 'to focus Size';
  if (intent.action === 'Leverage and margin') return 'to set its leverage';
  if (intent.action.startsWith('Size ')) return 'to set Size to ' + intent.action.slice(5);
  return 'for ' + intent.action;
}
function WorkspaceApp({
  at,
  leave,
  here,
  out,
  enter,
  looking,
  bolder,
  under = false,
}: Pick<ProductProps, 'at' | 'leave' | 'here' | 'out' | 'enter' | 'under'> & { looking?: Looking | null; bolder?: boolean | undefined }) {
  const p = usePlug();
  useFinish();
  const sharp = useSharp();
  const reader = useDeskReader();
  const [place, setPlace] = useState<Place>(() => {
    const asked = val(p.borrowed?.asked.read() ?? NOWHERE)?.market;
    return { page: 'desk', market: at?.market ?? asked ?? mostTraded(p) };
  });
  // The address says which market, also when somebody comes back to a desk that was already open; and it follows the desk.
  const asked = useRef(at?.market);
  // True only during the commit in which `arrive` adopted a new `at.market` before `setPlace` has re-rendered.
  const arrived = useRef(false);
  arrived.current = false;
  // Its words, until the list of markets has said which one they mean.
  const [unread, setUnread] = useState(at?.market ?? null);
  const arrive = useEffectEvent(() => {
    if (at?.market && at.market !== asked.current) {
      asked.current = at.market;
      arrived.current = true;
      setUnread(at.market);
      setPlace((prev) => (prev.market === at.market ? prev : { page: 'desk', market: at.market! }));
      limitTo(null);
      instruct(null);
    } else if (at && !at.market && place.market) {
      asked.current = place.market;
      here?.({ ...at, market: place.market });
    }
  });
  // The address leads here; the desk's own market is written back in the effect below.
  useEffect(() => arrive(), [at]);
  const follow = useEffectEvent(() => {
    if (arrived.current) return;
    if (at && place.market !== asked.current) {
      asked.current = place.market;
      here?.({ ...at, market: place.market });
    }
  });
  // The desk leads here; what the address says is read in the effect above.
  useEffect(() => follow(), [place.market]);
  const noticeAccount = useNoticeAccount(p),
    scope = useAccountScope();
  const [match, showMatch] = useState<{ account: typeof noticeAccount; scope: typeof scope; words: string } | null>(null);
  if (match && (match.account !== noticeAccount || match.scope !== scope)) showMatch(null);
  const [notice, say] = useState<{
      account: typeof noticeAccount;
      words: string;
      good: boolean;
      hint?: 'ticket' | undefined;
      /** The price or shortcut that waits for a ticket. It is kept nowhere else, so it goes with the question. */
      asks?: TicketQuestion | undefined;
    }>({
      account: noticeAccount,
      words: '',
      good: false,
    }),
    tell = useCallback(
      (words: string, good = false, hint?: 'ticket' | 'scan', asks?: TicketQuestion) => {
        if (hint === 'scan') return showMatch({ account: noticeAccount, scope, words });
        say((now) => (now.account === noticeAccount ? { account: noticeAccount, words, good, hint, asks } : now));
      },
      [noticeAccount, scope],
    );
  // A passing message belongs to the account that received it, even while the desk stays mounted.
  if (notice.account !== noticeAccount) say({ account: noticeAccount, words: '', good: false });
  // A ticket hint answers one shortcut. A new choice or layout makes that answer obsolete.
  useEffect(() => {
    if (notice.hint !== 'ticket') return;
    const { asks } = notice;
    let from: { x: number; y: number } | null = null;
    const dragged = (event: MouseEvent) => from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 4;
    let ended = false;
    const end = () => {
      ended = true;
      say((now) => (now === notice ? { account: noticeAccount, words: '', good: false } : now));
    };
    const take = (one: TicketChoice) => {
      end();
      if (!asks) return;
      const stay = one.typing();
      if ('price' in asks) {
        instruct(null);
        limitTo({ ...asks, seat: one.seat, stay });
        return;
      }
      // Finish the shortcut before React runs the button's own click, even when it chooses the opposite side.
      flushSync(() => instruct({ ...asks, ticket: one.seat, stay }));
      // The chosen ticket has heard it, even if it only moved the keyboard and kept no draft.
      instruct(null);
    };
    /** A press or a key inside one of the tickets answers the question. True while it stays open. */
    const answers = (event: Event): boolean => {
      if (!asks) return false;
      // A drag can end without a click, or back where it began.
      if (event.type === 'pointermove') return !dragged(event as PointerEvent);
      if (event.type === 'pointercancel') return false;
      // On the way there: the keyboard goes past the other ticket, and a ticket can wait behind a tab.
      if (event.type === 'focusin') return true;
      if (event.type !== 'resize' && (event.target as Partial<Element> | null)?.closest?.('[data-tab]')) return true;
      const one = ticketChoice(event.target, asks.market, 'price' in asks ? 'price' : 'shortcut');
      if (event.type === 'keydown') {
        const { key } = event as KeyboardEvent;
        if (key === 'Tab' || key === 'Shift') return true;
        if (!one || (key !== 'Enter' && key !== ' ')) return false;
        // The button's own click follows, and says it.
        if (one.clicks(key)) return true;
        if (key !== 'Enter') return false;
        // This Enter says which ticket. The next one opens its review.
        event.preventDefault();
        event.stopPropagation();
        take(one);
        return true;
      }
      if (event.type === 'pointerdown') {
        const { clientX: x, clientY: y } = event as PointerEvent;
        from = { x, y };
        return !!one && !one.acts;
      }
      if (event.type !== 'click') return false;
      // The press itself has already ended it anywhere else.
      if (!one) return true;
      const click = event as MouseEvent;
      if (one.acts || (click.detail && dragged(click))) return false;
      const box = event.target as HTMLInputElement;
      if (box.type === 'checkbox') {
        // A redraw in the middle of its own click puts the tick back. It is pressed once the ticket has what waited.
        event.preventDefault();
        event.stopPropagation();
        setTimeout(() => box.isConnected && box.click());
      }
      take(one);
      return true;
    };
    const dismiss = (event: Event) => {
      if (ended) return;
      if (event.type === 'keydown' && ((event as KeyboardEvent).repeat || (event as KeyboardEvent).isComposing)) return;
      if (event.type === 'focusin' && !(event.target as Partial<Element> | null)?.closest?.('.orderForm')) return;
      // Dismissing a background match says nothing about the ticket still waiting for an answer.
      if (
        (event.type === 'pointerdown' || (event.type === 'keydown' && ['Enter', ' '].includes((event as KeyboardEvent).key))) &&
        (event.target as Element | null)?.closest?.('[data-scan-note] button')
      )
        return;
      if (!answers(event)) end();
    };
    const changes = [
      'pointerdown',
      'keydown',
      'focusin',
      'resize',
      'pagehide',
      ...(asks ? (['click'] as const) : []),
      ...(asks && 'action' in asks ? (['pointermove', 'pointercancel'] as const) : []),
    ] as const;
    const windows = [window, ...beside].filter((win) => !win.closed);
    for (const win of windows) for (const name of changes) win.addEventListener(name, dismiss, true);
    return () => {
      for (const win of windows)
        if (win === window || beside.has(win)) for (const name of changes) win.removeEventListener(name, dismiss, true);
    };
  }, [notice, noticeAccount]);
  // Settled before anything below is drawn, so no box begins with a market that doesn't exist.
  const meant = useMeant(unread === place.market ? unread : null);
  if (meant) {
    setUnread(null);
    if (meant.market !== unread) setPlace({ page: 'desk', market: meant.market });
    if (!meant.known)
      say({ account: noticeAccount, words: `No market has the name in this address, so ${called(meant.market)} opened.`, good: false });
  }
  // Good news has been read after a moment; what went wrong stays until somebody has seen it.
  useEffect(() => {
    if (!notice.good) return;
    const end = setTimeout(() => say((now) => (now === notice ? { account: noticeAccount, words: '', good: false } : now)), 4500);
    return () => clearTimeout(end);
  }, [notice, noticeAccount]);
  useEffect(() => {
    if (looking?.words) tell(looking.words);
  }, [looking, tell]);
  const [modal, show] = useState<Dialog | null>(() => (recordOf(p) ? null : sharedAtStart())),
    [command, seed] = useState<{ text: string; chart: ReturnType<typeof searchChart> }>({ text: '', chart: null });
  // A shared trade opens by itself, and never over something that is being looked at or reviewed.
  const came = useCame();
  useEffect(() => {
    if (came) show((now) => now ?? { trade: came });
  }, [came]);
  // A push notification deep-link (`/trade/futures?symbol=BTC-PERP&stop=1`) opens the stop editor once live position and stops load.
  const positionsFeed = useFeed(p.positions);
  const positions = positionsFeed.is === 'known' ? positionsFeed.value : undefined;
  const stopLink = at?.room === 'desk' && at.part === 'stop' ? (at.market ?? place.market) : null;
  const openedStop = useRef<string | null>(null);
  useEffect(() => {
    if (!stopLink) {
      openedStop.current = null;
      return;
    }
    if (openedStop.current === stopLink || modal || p.mode === 'watching' || !positions?.length) return;
    const match = positions.find((pos) => pos.market === stopLink || base(pos.market) === base(stopLink));
    if (!match || match.guardsRead !== 'known') return;
    openedStop.current = stopLink;
    const shared = p.lines ? val(p.lines.now.read()) : null;
    const press = shared?.market === match.market ? shared.press : null;
    const stop =
      press && 'do' in press && press.do === 'protect' && press.stop !== 'keep' && press.stop !== 'none' && press.stop !== 'entry'
        ? press.stop
        : undefined;
    show({ edit: match, ...(stop ? { stop } : {}) });
    here?.({ room: 'desk', market: match.market });
  }, [stopLink, positions, modal, p.mode, p.lines, here]);
  // An order whose answer came late and that arrived whole needs nobody, so it is said in passing. Its own window says it there, so here it is said to
  // whoever closed that. After every other answer somebody may have to act: `SentLine` keeps those until they were read.
  const told = val(useFeed(toldOf(p)))?.find((one) => one.whole),
    heard = useRef({ account: noticeAccount, at: Date.now() }),
    reviewing = !!modal && typeof modal === 'object' && 'draft' in modal;
  useEffect(() => {
    if (heard.current.account !== noticeAccount) heard.current = { account: noticeAccount, at: Date.now() };
    if (!told || told.at <= heard.current.at) return;
    heard.current.at = told.at;
    // The line at the foot says it of an order that stands there.
    const there = sentOf(p)
      .read()
      .all.some((one) => isSent(one) && one.out.result === 'unanswered' && !!told.review && !!one.out.presses?.includes(told.review));
    if (!reviewing && !there) tell(told.words, told.reached);
  }, [told, reviewing, tell, noticeAccount, p]);
  const drafts = useMemo(() => makeDrafts(p.mode === 'watching' ? undefined : p.unsent), [p]);
  // A new choice, account, copy or run ends any question about a ticket.
  const forgetQuestion = useCallback(() => say((now) => (now.asks ? { account: now.account, words: '', good: false } : now)), []);
  useEffect(() => drafts.watch(forgetQuestion), [drafts, forgetQuestion]);
  const [settings, keepSettings] = useStored<DeskOptions>('desk', { volume: true, rail: true, levels: true });
  // It is a new function at every draw. As one that stays, the shell below stays too, and with it every box that reads it: a new shell draws the whole desk.
  const keeps = useRef(keepSettings);
  keeps.current = keepSettings;
  const setSettings = useCallback((next: DeskOptions) => keeps.current(next), []);
  const [limit, limitTo] = useState<DeskEventState['limit']>(null);
  const [pressed, press] = useState<DeskEventState['limit']>(null);
  const [instruction, instruct] = useState<Intent | null>(null);
  const [accepted, setAccepted] = useState<Draft | null>(null);
  /** Where the market on screen was chosen from. Another market, an order that was taken and leaving the desk all end it. */
  const [chosen, setChosen] = useState<Compared | null>(null),
    compared = chosen?.market === place.market ? chosen : null;
  if (chosen && !compared) setChosen(null);
  useAcceptedMargins(accepted);
  // Leaving the desk (including into hidden <Activity> or via browser Back) never leaves a stale Review dialog, draft instruction, or accepted leverage to replay on return.
  useEffect(
    () => () => {
      show(null);
      limitTo(null);
      instruct(null);
      setAccepted(null);
      setChosen(null);
    },
    [],
  );
  const askTicket = useCallback(
    (asks: TicketQuestion) => {
      const why =
        'price' in asks
          ? 'for ' +
            priced(
              asks.price,
              val(p.markets.read())?.find((one) => one.id === asks.market),
            )
          : purpose(asks);
      tell(`Choose the ${called(asks.market)} ticket ${why}: click it, or press Enter in it.`, false, 'ticket', asks);
    },
    [p, tell],
  );
  const prepare = useCallback(
    (intent: Intent) => {
      press(null);
      forgetQuestion();
      const { visible, matching } = visibleTickets(intent.market);
      if (!intent.example && intent.market === place.market && visible.length && !matching.length) {
        tell(`Open the ${called(intent.market)} ticket to edit this order.`, false, 'ticket');
        return;
      }
      // A mounted follower can still be waiting for layout. Keep both drafts before changing markets.
      const follows =
        intent.market !== place.market &&
        !matching.length &&
        (drafts.seats(place.market).length > 1 || visibleTickets(place.market).matching.length > 1);
      if (matching.length > 1 || follows) {
        if (follows) setPlace({ page: 'desk', market: intent.market });
        limitTo(null);
        instruct(null);
        askTicket(intent);
        return;
      }
      const ticket = matching[0]?.dataset.seat;
      // "Buy at market" is said about a market that isn't in the ticket: that is a whole new order, and nothing of an older one there slips into it.
      if (!drafts.has(intent.market) && (intent.example || /^(Buy|Sell)/.test(intent.action))) drafts.drop(intent.market);
      setPlace({ page: 'desk', market: intent.market });
      limitTo(null);
      instruct(ticket ? { ...intent, ticket } : intent);
    },
    [drafts, tell, place.market, askTicket, forgetQuestion],
  );
  // After a confirmed market switch the followers have registered their new market, including detached tickets.
  // Address just one ticket before paint. A hidden tab must never inherit the click when it comes back.
  useLayoutEffect(() => {
    if (!pressed) return;
    press(null);
    const seats = drafts.seats(pressed.market);
    if (seats.length === 1) limitTo({ ...pressed, seat: seats[0]! });
    else if (seats.length > 1) askTicket(pressed);
    else tell(`Open the ${called(pressed.market)} ticket to edit this order.`, false, 'ticket');
  }, [pressed, drafts, tell, askTicket]);
  const take = useCallback(
    (price: string, market: string, side?: 'long' | 'short', breaks?: boolean) => {
      forgetQuestion();
      instruct(null);
      limitTo(null);
      press({ market, price, side, breaks });
    },
    [forgetQuestion],
  );
  // The work area is shut before the native Search dialog can remember its opener.
  const beforeSearch = useRef<HTMLElement | ReturnType<typeof ticketOpener>>(null);
  const signedIn = val(useFeed(p.who))?.as === 'person';
  useLayoutEffect(() => {
    beforeSearch.current = null;
  }, [noticeAccount, signedIn]);
  const go = useCallback(
    (page: Page, market?: string, part?: string) => {
      beforeSearch.current = null;
      show(null);
      if (page !== 'desk') {
        if (!leave) {
          if (page === 'door' && enter) {
            enter();
            return;
          }
          show(page === 'markets' ? 'watch' : page === 'door' ? 'signIn' : 'account');
          return;
        }
        leave({ room: page as Room, ...(market ? { market } : {}), ...(part ? { part } : {}) });
        return;
      }
      setPlace((prev) => ({ page, market: market ?? prev.market }));
      limitTo(null);
      instruct(null);
    },
    [leave, enter],
  );
  const popup = useCallback((next: Popup | null, text = '') => {
    if (next === 'search') {
      const chart = searchChart(),
        on = document.activeElement;
      // Asked for again from a window it opened, the way back is still the one from before.
      if (typeof beforeSearch.current !== 'function') beforeSearch.current = chart && on instanceof HTMLElement ? on : ticketOpener(on);
      seed({ text, chart });
    }
    show(next);
  }, []);
  useLayoutEffect(() => {
    if (modal === 'search') return;
    const to = beforeSearch.current;
    // A window that Search opened over the ticket has the keys until it is put away. Then the amount goes on. An order's review ends that.
    if (typeof modal === 'string' && typeof to === 'function') return;
    beforeSearch.current = null;
    // A new dialog, a chosen destination or a replaced chart owns its own keys. A destination that opens a moment later takes them then.
    const chart = command.chart;
    if (modal || under || !to || document.activeElement !== document.body) return;
    // Left on the page, the next digit of an amount would be a trading key and set another size.
    if (!(to instanceof HTMLElement)) return to();
    if (!chart || !document.contains(to)) return;
    if (to.closest('[hidden],[inert],[data-shut]') || to.closest<HTMLElement>('[data-box]')?.dataset.box !== chart.id) return;
    if (to.closest<HTMLElement>('.chart')?.dataset.market === chart.market) to.focus({ preventScroll: true });
  }, [modal, command.chart, under]);
  const choose = useCallback(
    (from: { words: string; names: string }, market: string) => {
      // From one comparison to the next, the way back still leads to where they began.
      setChosen({ ...from, market, before: compared?.before ?? place.market });
      go('desk', market);
    },
    [go, place.market, compared],
  );
  const recompare = useCallback(() => {
    if (!compared) return;
    setChosen(null);
    go('desk', compared.before);
    popup('search', compared.words);
  }, [go, popup, compared]);
  const stood = useRef<HTMLElement | null>(null);
  const review = useCallback(
    (draft: Draft, hold?: RowHold) => {
      if (p.mode === 'watching') {
        tell(p.borrowed ? lookOnlyWords(p.borrowed.address) : 'View only · Leave view to trade.');
        return;
      }
      // The ticket may be on another screen. Ask for the review window while the press still belongs to the user.
      if (beside.size) window.focus();
      // The desk sleeps under the review and forgets where somebody stood. As in the search, only where the keyboard stood is returned to.
      const on = document.activeElement;
      if (on instanceof HTMLElement && on.closest('.workArea')) stood.current = on.matches(':focus-visible') ? on : null;
      show((current) => (current && typeof current === 'object' && 'draft' in current ? current : { draft, hold }));
    },
    [p, tell],
  );
  useEffect(() => {
    if (modal) return;
    const to = stood.current;
    stood.current = null;
    if (to?.isConnected && (!document.activeElement || document.activeElement === document.body)) to.focus({ preventScroll: true });
  }, [modal]);
  // Whose desk this is no longer counts from the press on: nothing of it stays open meanwhile.
  const signOut = useMemo(
    () =>
      out && signedIn
        ? () => {
            show(null);
            out();
          }
        : undefined,
    [out, signedIn],
  );
  const size = useSize(),
    sized = useRef(pageSize.asked());
  useEffect(() => {
    // Only a size somebody asked for is told: the desk also takes its own as it opens.
    if (sized.current === pageSize.asked()) return;
    sized.current = pageSize.asked();
    if (size !== null) tell('Size ' + Math.round(size * 100) + '%', true);
  }, [size, tell]);
  const asking = modal && typeof modal === 'object' && 'draft' in modal ? modal.draft : null;
  const connected = !!leave;
  const deskEvents = useMemo(() => ({ limit, accepted, instruction, asking, drafts }), [limit, accepted, instruction, asking, drafts]);
  const shell = useMemo(
    () => ({
      ...place,
      asking: null,
      drafts,
      connected,
      tell,
      go,
      out: signOut,
      popup,
      compared,
      choose,
      recompare,
      review,
      workspace: 'Trading' as const,
      layout: () => {},
      settings,
      setSettings,
      limit: null,
      accepted: null,
      instruction: null,
      prepare,
      at: (price: string, market: string, side?: 'long' | 'short', breaks?: boolean) => {
        if (p.mode === 'watching') {
          tell(p.borrowed ? lookOnlyWords(p.borrowed.address) : 'View only · Leave view to trade.');
          return;
        }
        if (market === place.market || drafts.has(market)) take(price, market, side, breaks);
        else {
          popup({ pressed: { price, market, side, breaks }, from: place.market });
          // It may have been pressed in a window of its own, and the question stands here.
          if (!document.hasFocus()) window.focus();
        }
      },
    }),
    // The mode is read when a price is pressed. Volatile ticket/review state flows through DeskEvents.
    [p, tell, connected, place, go, signOut, popup, compared, choose, recompare, review, settings, setSettings, prepare, take, drafts],
  );
  /** An order begun in another window goes to another market only after a yes, also for a key. */
  const keysAsk: KeysAsk = useRef(null);
  useEffect(() => {
    if (under) return;
    function keys(e: KeyboardEvent) {
      // Held a little long it is still one press, and never the browser's own search.
      if (e.repeat && isSearchKey(e)) e.preventDefault();
      if (e.defaultPrevented || e.isComposing || (e.repeat && !['ArrowUp', 'ArrowDown'].includes(e.key))) return;
      if (e.key === 'Escape' && modal && document.querySelector('.summit .later.over')) {
        e.preventDefault();
        show(null);
        return;
      }
      if (
        e.key === '?' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !(e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable=true]')) &&
        (!modal || modal === 'keyGuide')
      ) {
        e.preventDefault();
        popup(modal ? null : 'keyGuide');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        // A card gives way to it, and so does a window whose files aren't here yet. An open review decides that itself.
        if (modal !== 'search' && (!modal || typeof modal === 'string' || document.querySelector('.summit .later.over'))) popup('search');
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '.' && !modal) {
        e.preventDefault();
        popup('search', AGAIN);
        return;
      }
      if (
        e.key === 'Escape' &&
        compared &&
        !modal &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        !document.querySelector('.summit :popover-open, .summit [role=menu], .summit dialog[open], .summit [data-unit-menu]') &&
        !(e.target instanceof Element && e.target.closest('canvas,select,[contenteditable=true],dialog'))
      ) {
        e.preventDefault();
        (keysAsk.current?.recompare ?? recompare)();
        return;
      }
      if (
        modal ||
        document.querySelector('.summit :popover-open, .summit [role=menu]') ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (e.target instanceof Element &&
          e.target.closest('input,textarea,select,canvas,[contenteditable=true],[role=slider],[role=spinbutton],dialog'))
      )
        return;
      if (e.key === '/' && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        popup('search');
      }
      // The ticket says ↵: after B, S or a size key nobody stands in a field, and Enter still opens its review. What waits for an answer goes first.
      if (
        e.key === 'Enter' &&
        !e.shiftKey &&
        !(e.target instanceof Element && e.target.closest('button,a,summary,[role=button],[tabindex]')) &&
        !document.querySelector('.summit .waitReady')
      ) {
        // A detached ticket may come first. Page focus can identify a market, never one of two drafts for it.
        const { visible, matching } = visibleTickets(place.market);
        if (visible.length) {
          e.preventDefault();
          if (matching.length === 1) matching[0]!.requestSubmit();
          else if (matching.length) tell(`Choose the ${called(place.market)} ticket you want to review.`, false, 'ticket');
          else tell(`Open the ${called(place.market)} ticket to review this order.`, false, 'ticket');
        }
        return;
      }
      if (place.page === 'desk' && ['ArrowUp', 'ArrowDown'].includes(e.key)) {
        const direction = e.key === 'ArrowDown' ? 1 : -1;
        // Walk the displayed list, including custom lists and held markets.
        // Click the row so each linked panel follows its own market group.
        const watch = (e.target instanceof Element && e.target.closest('.watch')) || document.querySelector('.workArea .watch');
        const rows = Array.from(watch?.querySelectorAll<HTMLButtonElement>('button.watchrow') ?? []);
        const next = (index: number, length: number) =>
          index < 0 ? (direction > 0 ? 0 : length - 1) : (index + direction + length) % length;
        if (rows.length && watch?.getClientRects().length) {
          const focused = rows.findIndex((r) => r === e.target);
          const row = rows[next(focused < 0 ? rows.findIndex((r) => r.classList.contains('selected')) : focused, rows.length)]!;
          e.preventDefault();
          if (focused >= 0) row.focus({ preventScroll: true });
          row.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          row.click();
          return;
        }
        const ids = val(p.watchlist.read());
        if (ids?.length) {
          e.preventDefault();
          (keysAsk.current?.go ?? go)('desk', ids[next(ids.indexOf(place.market), ids.length)]);
        }
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [go, p, place, modal, popup, compared, recompare, under, tell]);
  // After the desk's own keys listen: whoever asked for the search before the desk stood gets it now, with every letter since.
  const entry = useContext(DeskEntry);
  useEffect(() => {
    // The way around stands over it: what they typed is for the line that it opens (`ui/around/`), or for this one if it doesn't come.
    if (under) return;
    if (entry?.searching()) popup('search');
    else entry?.cancel();
  }, [entry, popup, under]);
  // How the desk looks now, for the first moment of their next visit.
  const front = useRef(place.market);
  front.current = place.market;
  useEffect(() => {
    if (under || p.replayAt !== undefined || p.mode === 'watching') return;
    return p.lastPicture?.('last', (user) => import('./last-picture').then((one) => one.take(user, front.current)));
  }, [p, under]);
  const seat = useContext(DeskSeat);
  useEffect(() => {
    const what = seat?.take();
    if (what === 'desks' || what === 'add') document.querySelector<HTMLElement>(`[data-${what}]`)?.click();
    else if (what) popup(what);
  }, [seat, popup]);
  useEffect(() => {
    // Once the desk is open and settled, warm Review, Search, the settings and the menus of the boxes and the chart so Enter, ⌘K and the gear open with 0 ms wait (never fetched on Home).
    const t = setTimeout(() => {
      ReviewModal.near();
      PriceFromModal.near();
      CommandsModal.near();
      SettingsModal.near();
      BoxMenus.near();
      ChartMenus.near();
    }, 400);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => bringWayOut(WAY_OUT), []);
  useWentOn(p, !!under, (goOn) => show((now) => now ?? { goOn, back: true }));
  const { reader: reads } = reader;
  useEffect(() => {
    let gone = false,
      stop = (): void => {
        gone = true;
      };
    const t = setTimeout(
      () =>
        void import('./practise').then(
          (m) => {
            if (!gone) stop = m.practise(reads);
          },
          // Whoever opens Search asks for its files again, and hears of it.
          () => {},
        ),
      400,
    );
    return () => {
      clearTimeout(t);
      stop();
    };
  }, [reads]);
  // What a reload would lose: a window that stands open, a half-written order, words that nobody has read yet.
  const holdsOn = useEffectEvent(
    () => !!modal || !!(notice.words && !notice.good) || !!deskOf(p).said() || p.replayAt !== undefined || p.mode === 'watching',
  );
  useEffect(() => staysFor(() => holdsOn()), []);
  // Also while the desk rests behind Home, where an effect of the other kind would have ended.
  useInsertionEffect(() => staysFor(() => drafts.any()), [drafts]);
  const shutModal = useCallback(() => show(null), []);
  useShutBehind(!!modal || under);
  return (
    <Shell.Provider value={shell}>
      <DeskEvents.Provider value={deskEvents}>
        <Bench bolder={!!bolder} keys={keysAsk}>
          <Bolder on={!!bolder} />
          <div
            className="summit"
            data-covered={modal || under ? '' : undefined}
            data-finish={finish.read()}
            style={{ '--px': 1 / sharp + 'px', '--one': Math.max(1, Math.round(sharp)) / sharp + 'px' } as CSSProperties}
          >
            <div className="workArea" data-shut={modal || under ? '' : undefined} aria-hidden={modal || under ? true : undefined}>
              {WORK}
            </div>
            {/* One below the other: what was just pressed never takes the place of an answer nobody has read yet. */}
            <div className="notices">
              {match && (
                <div role="status" className="notice good" data-scan-note>
                  <span>{match.words}</span>
                  <Tool name="close" label="Dismiss scan notification" click={() => showMatch(null)} />
                </div>
              )}
              {notice.words && (
                <div role={notice.good ? 'status' : 'alert'} className={'notice' + (notice.good ? ' good' : '')}>
                  <span>{dollars(notice.words)}</span>
                  <Tool name="close" label="Dismiss notification" click={() => tell('')} />
                </div>
              )}
            </div>
            {modal === 'signIn' && (
              <Card title="Sign in">
                <p>Sign in from the app. You can keep looking around here.</p>
                <button className="primary" onClick={() => popup(null)}>
                  Back to the desk
                </button>
              </Card>
            )}
            <DeskSearch opened={modal === 'search'} shut={shutModal} first={command.text} chart={command.chart} reader={reader} />
            {modal === 'settings' && <SettingsModal shut={shutModal} props={NO_PROPS} />}
            {modal === 'real' && p.real && <RealTradesModal shut={shutModal} props={{ real: p.real }} />}
            {modal === 'lists' && p.daily && <ListsModal shut={shutModal} props={{ daily: p.daily }} />}
            {(modal === 'keys' || modal === 'keyGuide') && <ShortcutsModal shut={shutModal} props={{ guide: modal === 'keyGuide' }} />}
            {modal === 'account' && <AccountBox />}
            {modal === 'oneClick' && <OneClickModal shut={shutModal} props={NO_PROPS} />}
            {modal === 'slippage' && p.slippage && <SlippageModal shut={shutModal} props={NO_PROPS} />}
            {modal === 'watch' && (
              <Card title="Markets">
                <div style={{ height: 'calc(52*var(--vh,1vh))', display: 'grid' }}>
                  <Watch />
                </div>
              </Card>
            )}
            {modal === 'risk' && <RiskModal shut={shutModal} props={{}} />}
            {modal === 'leave' && <LeaveModal shut={shutModal} props={{}} />}
            {modal === 'flow' && <FlowBox />}
            {modal &&
              typeof modal === 'object' &&
              (p.mode === 'watching' ? (
                <AccountBox />
              ) : 'share' in modal ? (
                <ShareModal shut={shutModal} props={{ row: modal.share }} />
              ) : 'trade' in modal ? (
                <SharedTradeModal shut={shutModal} props={{ raw: modal.trade }} />
              ) : 'edit' in modal ? (
                <EditModal shut={shutModal} props={{ item: modal.edit, ...(modal.stop ? { stop: modal.stop } : {}) }} />
              ) : 'margin' in modal ? (
                <EditMarginModal shut={shutModal} props={{ r: modal.margin }} />
              ) : 'morning' in modal ? (
                <MorningModal shut={shutModal} props={{ open: modal.morning }} />
              ) : 'pressed' in modal ? (
                <PriceFromModal
                  shut={shutModal}
                  props={{
                    ...modal.pressed,
                    from: modal.from,
                    keep: shutModal,
                    take: () => {
                      show(null);
                      setPlace({ page: 'desk', market: modal.pressed.market });
                      take(modal.pressed.price, modal.pressed.market, modal.pressed.side, modal.pressed.breaks);
                    },
                  }}
                />
              ) : 'goOn' in modal ? (
                <GoOnModal {...modal} close={shutModal} />
              ) : 'receipt' in modal ? (
                <PastReceiptModal kept={modal.receipt} close={shutModal} />
              ) : 'sent' in modal ? (
                <SentReceiptModal sent={modal.sent} close={shutModal} />
              ) : (
                <ReviewModal
                  key={modal.draft.do}
                  hold={modal.hold}
                  sends={(press) => drafts.sends(press, modal.draft)}
                  accepted={(draft, press, sure) => {
                    if (draft.do === 'open' || draft.do === 'ladder' || draft.do === 'close')
                      drafts[sure ? 'went' : 'frees'](draft.market, press, draft);
                    setAccepted(draft);
                    setChosen(null);
                    stood.current = null;
                    limitTo(null);
                    instruct(null);
                  }}
                  refused={(draft, press) => {
                    if ('market' in draft && draft.market) drafts.refused(draft.market, press, modal.draft);
                  }}
                  settles={(draft, press, went) => {
                    if (!('market' in draft) || !draft.market) return;
                    if (went) drafts.settled(draft.market, press);
                    else drafts.refused(draft.market, press, modal.draft);
                  }}
                  draft={modal.draft}
                  close={shutModal}
                />
              ))}
          </div>
        </Bench>
      </DeskEvents.Provider>
    </Shell.Provider>
  );
}
/** Each part of it hears by itself of what it shows. As one piece it isn't drawn again with everything around it, such as at each way here and back. */
const WORK = (
  <>
    <DraftKeeper />
    <Pulse />
    <ActivityNotice />
    <Top />
    <MovingStop>
      <TicketLink>
        <WithHands>
          <Desk />
          <Rooms />
        </WithHands>
      </TicketLink>
      <Footer />
    </MovingStop>
  </>
);
// Forget retained rows, draft edits and pending dialogs at an account boundary.
function AccountScope({
  source,
  ...props
}: { source: Live<Looking | null>; bolder?: boolean | undefined } & Pick<
  ProductProps,
  'at' | 'leave' | 'here' | 'out' | 'enter' | 'under'
>) {
  const state = val(useFeed(source)),
    p = usePlug();
  const scope = p.mode === 'watching' ? (state?.state === 'open' ? state.address : 'opening') : 'own';
  return <WorkspaceApp key={scope} {...props} looking={state} />;
}
/** The desk. Alone it opens as `out/desk.html`; inside the desktop it is one of its rooms. */
function Desktop({ plug, version, ...rest }: ProductProps & { version: FinishId; bolder?: boolean }) {
  useLayoutEffect(() => {
    finish.set(version);
  }, [version]);
  const now = (
    <Engine.Provider value={plug}>
      <DeskEntrance>{plug.looking ? <AccountScope source={plug.looking} {...rest} /> : <WorkspaceApp {...rest} />}</DeskEntrance>
    </Engine.Provider>
  );
  const then = (past: Plug, market: string) => (
    <Engine.Provider value={past}>
      <DeskEntrance>
        <RecordedWorkspace market={market} leave={rest.leave} bolder={rest.bolder} />
      </DeskEntrance>
    </Engine.Provider>
  );
  if (plug.replayAt !== undefined) return now;
  return (
    <PastSwitch plug={plug} draw={then}>
      {plug.replay && recordedOn() ? (
        <Times plug={plug} leave={rest.leave} ahead={rest.ahead} recorded={then}>
          {now}
        </Times>
      ) : (
        now
      )}
    </PastSwitch>
  );
}
/** Its market stays its own: the address goes on saying which one the desk of now shows. */
function RecordedWorkspace({ market, leave, bolder }: { market: string; leave: ProductProps['leave']; bolder?: boolean | undefined }) {
  const at = useMemo(() => ({ room: 'desk' as const, market }), [market]);
  return <WorkspaceApp at={at} leave={leave} bolder={bolder} />;
}
/** The page around it draws itself again at every step; the desk only when something it was given changed. */
export default memo(Desktop);
