/**
 * Both futures room — lives inside Home's Night liquid glass (`ui/glass`) on desktop
 * and `ui/phone` on phone. Desk stays pure Desk with one quiet top line while picking a decision.
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProductProps } from '../../base/house';
import { foldDesk } from '../../base/fold-desk';
import { still } from '../../base/known';
import {
  doneRecorded,
  handedOver,
  outcomeHere,
  recordedOn,
  recordedSession,
  runRecorded,
  standOn,
  type Outcome,
} from '../../base/recorded';
import { firstLook } from '../../base/first-look';
import { useLive } from '../../base/use-live';
import type { Live, Plug } from '../../plug';
import type { Book as BorrowedBook, CopyNow } from '../../plug/copy';
import type {
  ReplayDecision,
  ReplayOwnOwner,
  ReplayRunResult,
  ReplayScenarioPublic,
  ReplayScenarioSummary,
  ReplayTrade,
} from '../../plug/replay';
import { Face } from '../columns/kit';
import { Pane as GlassPane } from '../glass/pool';
import { Pane as PhonePane } from '../phone/pool';
import { T0CandleChart } from './charts';
import { coinOf, deltaTone, px, quantity, signedUsd, clock, dateTime, dateWindow, inOwnTime } from './format';
import { MobileTicket } from './mobile-ticket';
import { OutcomeView } from './outcome';
import { rememberReplay } from './recent';
import { createReplayPlug } from './replay-plug';
import './replay.css';

const Desktop = lazy(() => import('../desk'));

const ADDRESS_RE = /^0x[a-f0-9]{40}$/i;
const EMPTY_BOOKS: readonly BorrowedBook[] = [];
const NO_BOOKS: Live<readonly BorrowedBook[]> = still({ is: 'known', value: EMPTY_BOOKS, at: 0 });
const NO_COPY: Live<CopyNow> = still({ is: 'known', value: { at: 'none' }, at: 0 });
const NO_WALLETS: Live<{ used: string | null }> = still({ is: 'known', value: { used: null }, at: 0 });
const NO_OWN_OWNER: Live<ReplayOwnOwner> = still({ is: 'known', value: { address: null, unknown: false }, at: 0 });

function shortAddr(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

export function ReplayRoom({
  plug,
  back,
  toTrades,
  phone,
  leave,
  onDeskOpen,
  trade = null,
}: {
  readonly plug: Plug;
  readonly back: () => void;
  /** The way back for somebody who came from one of their trades. */
  readonly toTrades?: () => void;
  readonly phone: boolean;
  readonly leave?: ProductProps['leave'];
  readonly onDeskOpen?: (open: boolean) => void;
  readonly trade?: ReplayTrade | null;
}) {
  const replay = plug.replay;
  const booksState = useLive(plug.copy?.books ?? NO_BOOKS);
  const copyState = useLive(plug.copy?.now ?? NO_COPY);
  const walletsState = useLive(plug.person?.wallets ?? NO_WALLETS);
  const ownOwnerState = useLive(replay?.ownOwner ?? NO_OWN_OWNER);
  const ownOwner: ReplayOwnOwner = 'value' in ownOwnerState ? ownOwnerState.value : { address: null, unknown: false };
  const walletUsed =
    'value' in walletsState && walletsState.value.used && ADDRESS_RE.test(walletsState.value.used) ? walletsState.value.used : null;
  const ownAddress = ownOwner.address ?? walletUsed;
  const ownAddressRef = useRef(ownAddress);
  ownAddressRef.current = ownAddress;
  const waitingForOwn = ownOwner.unknown && !ownAddress;
  const waitingForOwnRef = useRef(waitingForOwn);
  waitingForOwnRef.current = waitingForOwn;
  const books = 'value' in booksState ? booksState.value : EMPTY_BOOKS;
  const booksRef = useRef(books);
  booksRef.current = books;
  const hasBooks = books.length > 0;

  const [clearedTradeKey, setClearedTradeKey] = useState<string | null>(null);
  const [customLoaded, setCustomLoaded] = useState<boolean>(false);
  const propTradeKey = trade ? `${trade.market}:${trade.openedAt}:${trade.closedAt}` : null;
  const activeTrade = trade && propTradeKey !== clearedTradeKey ? trade : null;
  const activeTradeKey = activeTrade ? `${activeTrade.market}:${activeTrade.openedAt}:${activeTrade.closedAt}` : null;
  const activeTradeRef = useRef(activeTrade);
  activeTradeRef.current = activeTrade;

  type AccountTarget =
    | { readonly kind: 'read'; readonly address: string }
    | { readonly kind: 'borrowed'; readonly address: null }
    | { readonly kind: 'copied'; readonly owner: string | null; readonly address: string | null; readonly copiedAt: number }
    | { readonly kind: 'own'; readonly owner: string }
    | { readonly kind: 'waiting' };

  const accountTarget = useMemo<AccountTarget | null>(() => {
    if ('value' in copyState) {
      const now = copyState.value;
      if (now.at === 'read') return now.found.address ? { kind: 'read', address: now.found.address } : { kind: 'borrowed', address: null };
      if (now.at === 'copied') {
        return { kind: 'copied', owner: ownAddress, address: now.made.address, copiedAt: now.made.copied };
      }
    }
    if (ownOwner.unknown) return { kind: 'waiting' };
    if (ownAddress) return { kind: 'own', owner: ownAddress };
    return null;
  }, [copyState, ownOwner.unknown, ownAddress]);
  const accountKey = !accountTarget
    ? 'none'
    : accountTarget.kind === 'waiting'
      ? 'waiting'
      : accountTarget.kind === 'copied'
        ? `copied:${accountTarget.owner ?? ''}:${accountTarget.address ?? 'borrowed'}:${accountTarget.copiedAt}`
        : accountTarget.kind === 'own'
          ? `own:${accountTarget.owner}`
          : `${accountTarget.kind}:${accountTarget.address ?? ''}`;
  const targetKey = activeTradeKey
    ? waitingForOwn
      ? `trade-waiting:${activeTradeKey}`
      : `trade:${activeTradeKey}:${ownAddress ?? 'none'}`
    : accountKey;
  const targetRef = useRef(accountTarget);
  targetRef.current = accountTarget;

  const [summaries, setSummaries] = useState<readonly ReplayScenarioSummary[]>([]);
  /** What somebody decided on the desk. It has run already, so this room begins on its outcome. */
  const [handed, setHanded] = useState<Outcome | null>(() => (replay && !phone ? handedOver() : null));
  /** The page was loaded again on an outcome: the same decision runs again and ends to the cent as it did. */
  const [returned, setReturned] = useState(() => (replay && !phone && !handed && recordedOn() ? outcomeHere() : null));
  const fromDesk = handed !== null || returned != null;
  const [scenario, setScenario] = useState<ReplayScenarioPublic | null>(handed?.scenario ?? null);
  const [ownAccount, setOwnAccount] = useState<boolean>(false);
  const [selectedSymbol, setSelectedSymbol] = useState<string>(handed?.scenario.primaryMarket ?? 'BTC-PERP');
  const [result, setResult] = useState<ReplayRunResult | null>(handed?.result ?? null);
  const [lastDecision, setLastDecision] = useState<ReplayDecision>(handed?.decision ?? null);
  const [loading, setLoading] = useState<boolean>(!handed);
  const [lookingUp, setLookingUp] = useState<boolean>(false);
  const [lookupPhase, setLookupPhase] = useState<string>('');
  const [showProgress, setShowProgress] = useState<boolean>(false);
  const [running, setRunning] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [addrWarn, setAddrWarn] = useState<string>('');
  const [infoOpen, setInfoOpen] = useState<boolean>(false);
  const [addressDraft, setAddressDraft] = useState<string>('');
  const selectedByVisitor = useRef(fromDesk);
  const loadedTargetKey = useRef<string | null>(null);
  const prevTargetKey = useRef<string>(targetKey);
  const requestGen = useRef(0);
  const sending = useRef(false);
  const lookupAbortRef = useRef<AbortController | null>(null);

  // Reveal detailed progress words and a cancel button once a public lookup runs past one second.
  useEffect(() => {
    if (!lookingUp) {
      setShowProgress(false);
      return;
    }
    const timer = setTimeout(() => setShowProgress(true), 1_000);
    return () => clearTimeout(timer);
  }, [lookingUp]);

  const cancelLookup = useCallback(() => {
    const active = lookupAbortRef.current;
    lookupAbortRef.current = null;
    active?.abort();
    requestGen.current += 1;
    selectedByVisitor.current = true;
    setLookingUp(false);
    setLoading(false);
    setLookupPhase('');
    setShowProgress(false);
    setError('');
  }, []);

  // Close "What is estimated" disclosure sheet on Escape
  useEffect(() => {
    if (!infoOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setInfoOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [infoOpen]);

  const loadScenario = useCallback(
    async (scenarioId: string) => {
      if (!replay || sending.current || lookingUp) return;
      const gen = ++requestGen.current;
      selectedByVisitor.current = true;
      setLoading(true);
      setError('');
      setResult(null);
      setInfoOpen(false);
      const res = await replay.scenario(scenarioId);
      if (requestGen.current !== gen) return;
      setLoading(false);
      if (!res.ok) {
        setError(res.words);
        return;
      }
      setOwnAccount(false);
      setCustomLoaded(true);
      setScenario(res.value);
      setSelectedSymbol(res.value.primaryMarket);
    },
    [replay, lookingUp],
  );

  const loadFromAddress = useCallback(
    async (raw: string, isOwn = false) => {
      if (!replay || sending.current) return;
      const trimmed = raw.trim();
      if (!ADDRESS_RE.test(trimmed)) {
        setAddrWarn('Use only a public 0x address (42 characters). Never paste a private key or recovery words.');
        return;
      }
      lookupAbortRef.current?.abort();
      const controller = new AbortController();
      lookupAbortRef.current = controller;
      const gen = ++requestGen.current;
      setAddrWarn('');
      setError('');
      selectedByVisitor.current = true;
      setScenario(null);
      setResult(null);
      setInfoOpen(false);
      setLoading(false);
      setLookupPhase('');
      setLookingUp(true);
      const res = await replay.fromAddress(
        { address: trimmed },
        {
          signal: controller.signal,
          onProgress: (phase) => {
            if (requestGen.current === gen && !controller.signal.aborted) setLookupPhase(phase);
          },
        },
      );
      if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
      if (requestGen.current !== gen || controller.signal.aborted) return;
      setLookingUp(false);
      setLookupPhase('');
      if (!res.ok) {
        setError(res.words);
        return;
      }
      if (!res.value.ok) {
        setError(res.value.words);
        return;
      }
      setOwnAccount(isOwn);
      setCustomLoaded(true);
      setResult(null);
      setInfoOpen(false);
      setAddressDraft('');
      setScenario(res.value.scenario);
      setSelectedSymbol(res.value.scenario.primaryMarket);
      rememberReplay(trimmed, res.value.scenario, { startMs: res.value.scenario.startMs, endMs: res.value.scenario.endMs });
    },
    [replay],
  );

  // Never show a sample first when the person's own, read, or copied account exists.
  // Keyed by targetKey so switching accounts on Home (including phone <Activity>) clears the previous replay cleanly.
  useEffect(() => {
    // Whose account this is was only now read. The outcome that stands here is nobody's, so it stays.
    if (fromDesk && prevTargetKey.current === 'waiting') prevTargetKey.current = targetKey;
    if (prevTargetKey.current !== targetKey) {
      prevTargetKey.current = targetKey;
      loadedTargetKey.current = null;
      selectedByVisitor.current = false;
      requestGen.current += 1;
      setCustomLoaded(false);
      setScenario(null);
      setResult(null);
      setLastDecision(null);
      setOwnAccount(false);
      setError('');
      setInfoOpen(false);
    }

    if (loadedTargetKey.current === targetKey || selectedByVisitor.current) return;
    if (!replay) {
      loadedTargetKey.current = targetKey;
      setLoading(false);
      setError('Ten-minute replay is unavailable right now.');
      return;
    }
    try {
      sessionStorage.removeItem('intafaced.replay.autoCopied');
    } catch {
      // storage unavailable
    }

    let alive = true;
    const gen = ++requestGen.current;
    setLoading(true);
    void (async () => {
      const list = await replay.scenarios();
      if (!alive || requestGen.current !== gen) return;
      if (list.ok) setSummaries(list.value);
      if (selectedByVisitor.current) {
        setLoading(false);
        return;
      }

      if (!list.ok) {
        loadedTargetKey.current = targetKey;
        setLoading(false);
        setError(list.words);
        return;
      }

      const target = targetRef.current;
      const scopedTrade = activeTradeRef.current;
      if (target?.kind === 'waiting' || (scopedTrade && waitingForOwnRef.current)) {
        // Show the picker while the wallet is locked or still restoring; the effect re-runs automatically once targetKey resolves.
        setLoading(false);
        return;
      }

      if (scopedTrade) {
        if (!ownAddressRef.current || !replay.ownAccount) {
          loadedTargetKey.current = targetKey;
          setLoading(false);
          setError('Sign in with your play-money account to replay this trade.');
          return;
        }
        lookupAbortRef.current?.abort();
        const controller = new AbortController();
        lookupAbortRef.current = controller;
        setLookupPhase('');
        setLookingUp(true);
        const from = await replay.ownAccount({
          trade: scopedTrade,
          signal: controller.signal,
          onProgress: (phase) => {
            if (alive && requestGen.current === gen && !controller.signal.aborted) setLookupPhase(phase);
          },
        });
        if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
        if (!alive || requestGen.current !== gen || selectedByVisitor.current || controller.signal.aborted) return;
        loadedTargetKey.current = targetKey;
        setLookingUp(false);
        setLookupPhase('');
        setLoading(false);
        if (!from.ok) {
          setError(from.words);
        } else if (!from.value.ok) {
          setError(from.value.words);
        } else {
          setOwnAccount(from.value.scenario.source === 'practice');
          setScenario(from.value.scenario);
          setSelectedSymbol(from.value.scenario.primaryMarket);
        }
        return;
      }

      if ((target?.kind === 'own' || target?.kind === 'copied') && target.owner && replay.ownAccount) {
        lookupAbortRef.current?.abort();
        const controller = new AbortController();
        lookupAbortRef.current = controller;
        setLookupPhase('');
        setLookingUp(true);
        const from = await replay.ownAccount({
          signal: controller.signal,
          onProgress: (phase) => {
            if (alive && requestGen.current === gen && !controller.signal.aborted) setLookupPhase(phase);
          },
        });
        if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
        if (!alive || requestGen.current !== gen || selectedByVisitor.current || controller.signal.aborted) return;
        loadedTargetKey.current = targetKey;
        setLookingUp(false);
        setLookupPhase('');
        setLoading(false);
        if (!from.ok) {
          setError(from.words);
        } else if (!from.value.ok) {
          setError(from.value.words);
        } else {
          setOwnAccount(from.value.scenario.source === 'practice');
          setScenario(from.value.scenario);
          setSelectedSymbol(from.value.scenario.primaryMarket);
          if (from.value.scenario.address) {
            rememberReplay(from.value.scenario.address, from.value.scenario, {
              startMs: from.value.scenario.startMs,
              endMs: from.value.scenario.endMs,
            });
          }
        }
        return;
      }

      const publicAddress =
        target?.kind === 'read'
          ? target.address
          : target?.kind === 'copied'
            ? target.address
            : target?.kind === 'own'
              ? target.owner
              : null;
      if (publicAddress) {
        lookupAbortRef.current?.abort();
        const controller = new AbortController();
        lookupAbortRef.current = controller;
        setLookupPhase('');
        setLookingUp(true);
        const from = await replay.fromAddress(
          { address: publicAddress },
          {
            signal: controller.signal,
            onProgress: (phase) => {
              if (alive && requestGen.current === gen && !controller.signal.aborted) setLookupPhase(phase);
            },
          },
        );
        if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
        if (!alive || requestGen.current !== gen || selectedByVisitor.current || controller.signal.aborted) return;
        loadedTargetKey.current = targetKey;
        setLookingUp(false);
        setLookupPhase('');
        setLoading(false);
        if (!from.ok) {
          setError(from.words);
        } else if (!from.value.ok) {
          // Account lacks enough history: say so in one sentence and offer a recorded session in one press.
          setError(from.value.words);
        } else {
          setOwnAccount(target?.kind === 'own');
          setScenario(from.value.scenario);
          setSelectedSymbol(from.value.scenario.primaryMarket);
          rememberReplay(publicAddress, from.value.scenario, { startMs: from.value.scenario.startMs, endMs: from.value.scenario.endMs });
        }
        return;
      }

      const currentBooks = booksRef.current;
      const needsBorrowed = target?.kind === 'borrowed' || (target?.kind === 'copied' && target.address === null);
      if (needsBorrowed && currentBooks.length > 0) {
        lookupAbortRef.current?.abort();
        const controller = new AbortController();
        lookupAbortRef.current = controller;
        setLookupPhase('');
        setLookingUp(true);
        let lastWords = 'This account does not have a complete ten-minute window to replay right now.';
        for (const book of currentBooks.slice(0, 3)) {
          const from = await replay.fromAddress(
            { book: book.id },
            {
              signal: controller.signal,
              onProgress: (phase) => {
                if (alive && requestGen.current === gen && !controller.signal.aborted) setLookupPhase(phase);
              },
            },
          );
          if (!alive || requestGen.current !== gen || selectedByVisitor.current || controller.signal.aborted) return;
          if (from.ok && from.value.ok) {
            if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
            loadedTargetKey.current = targetKey;
            setLookingUp(false);
            setLookupPhase('');
            setLoading(false);
            setOwnAccount(false);
            setScenario(from.value.scenario);
            setSelectedSymbol(from.value.scenario.primaryMarket);
            return;
          }
          if (!from.ok) lastWords = from.words;
          else if (!from.value.ok) lastWords = from.value.words;
        }
        if (lookupAbortRef.current === controller) lookupAbortRef.current = null;
        loadedTargetKey.current = targetKey;
        setLookingUp(false);
        setLookupPhase('');
        setLoading(false);
        setError(lastWords);
        return;
      }

      // No own, read, or copied account: wait for a public address or recorded pick (no unsolicited sample flash when they came to paste).
      if (!needsBorrowed) loadedTargetKey.current = targetKey;
      setLoading(false);
    })();
    return () => {
      alive = false;
      lookupAbortRef.current?.abort();
      lookupAbortRef.current = null;
      requestGen.current += 1;
      setLookingUp(false);
      setLookupPhase('');
      setLoading(false);
    };
  }, [replay, targetKey, hasBooks, fromDesk]);

  const runDecision = useCallback(
    async (decisionB: ReplayDecision, decisionA: ReplayDecision = null) => {
      if (!replay || !scenario) return { ok: false as const, words: 'No replay scenario is loaded.' };
      if (loading || lookingUp) return { ok: false as const, words: 'Wait for the replay to finish loading.' };
      if (sending.current) return { ok: false as const, words: 'A replay run is already in progress.' };
      const gen = requestGen.current;
      sending.current = true;
      setRunning(true);
      setError('');
      setInfoOpen(false);
      const res = await replay
        .run({ scenarioId: scenario.id, decisionB, decisionA })
        .catch(() => ({ ok: false as const, words: 'The replay did not finish. Try again.' }))
        .finally(() => {
          sending.current = false;
          setRunning(false);
        });
      if (requestGen.current !== gen) return { ok: false as const, words: 'Replay target changed.' };
      if (!res.ok) {
        setError(res.words);
        return { ok: false as const, words: res.words };
      }
      if (res.value.scenarioId !== scenario.id) {
        const words = 'This receipt belongs to a different replay. Load the account again.';
        setError(words);
        return { ok: false as const, words };
      }
      if (scenario.address) {
        rememberReplay(scenario.address, scenario, {
          startMs: res.value.startMs,
          endMs: res.value.endMs,
          ...(res.value.traderChangeBeforeFunding !== undefined ? { traderChangeBeforeFunding: res.value.traderChangeBeforeFunding } : {}),
        });
      }
      if (scenario.source === 'recorded') doneRecorded();
      foldDesk(() => {
        setLastDecision(decisionB);
        setResult(res.value);
      }, true);
      return { ok: true as const };
    },
    [replay, scenario, loading, lookingUp],
  );

  // They came from the desk again, with another decision, while this room was only out of sight.
  useLayoutEffect(() => {
    const it = replay && !phone ? handedOver() : null;
    if (!it) return;
    selectedByVisitor.current = true;
    setHanded(it);
    setReturned(null);
    setScenario(it.scenario);
    setSelectedSymbol(it.scenario.primaryMarket);
    setLastDecision(it.decision);
    setResult(it.result);
    setLoading(false);
    setError('');
  }, [replay, phone]);
  // The page of this outcome keeps the decision, not the figures: loaded again, the same ten minutes run again.
  useEffect(() => {
    if (handed) return standOn(handed.scenario.id, handed.decision);
    return returned ? standOn(returned.id, returned.decision) : undefined;
  }, [handed, returned]);
  useEffect(() => {
    if (!replay || !returned) return;
    let gone = false,
      ran = false;
    const session = recordedSession(replay, returned.id),
      run = async (): Promise<void> => {
        const now = session.read();
        if (now.is === 'unknown') {
          setLoading(false);
          setError(now.why || 'The recorded trade did not load.');
          return;
        }
        if (now.is !== 'known' || gone || ran) return;
        ran = true;
        const it = await runRecorded(replay, now.value, returned.decision);
        if (gone) return;
        setLoading(false);
        if (!it.ok) return setError(it.words);
        setScenario(now.value);
        setSelectedSymbol(now.value.primaryMarket);
        setLastDecision(returned.decision);
        setResult(it.value);
      };
    const stop = session.watch(() => void run());
    void run();
    return () => {
      gone = true;
      stop();
    };
  }, [replay, returned]);

  // Isolated Plug for our real Summit <Desktop> on Mac — never touches the user's real account.
  const replayPlug = useMemo(() => {
    if (!scenario) return null;
    return createReplayPlug({
      scenario,
      onDecision: (decision) => runDecision(decision, null),
    });
  }, [scenario, runDecision]);

  const deskAt = useMemo(() => (scenario ? { room: 'desk' as const, market: selectedSymbol } : undefined), [scenario, selectedSymbol]);
  const handleDeskHere = useCallback((v: { readonly market?: string }) => {
    if (v.market) setSelectedSymbol(v.market);
  }, []);
  const handleDeskLeave = useCallback(
    (to: Parameters<NonNullable<ProductProps['leave']>>[0]) => {
      if (to.room === 'home') back();
      else leave?.(to);
    },
    [back, leave],
  );

  /** Their own trades: where Home reads a public address, or borrows an account. The hand is already in the field. */
  const toOwn = useCallback(() => {
    if (plug.copy) firstLook(plug.copy, back);
    else back();
    let tries = 0;
    const find = (): void => {
      const field = [...document.querySelectorAll<HTMLInputElement>('.ft-input input')].find((x) => x.getClientRects().length > 0);
      if (field) field.focus({ preventScroll: true });
      else if (tries++ < 60) requestAnimationFrame(find);
    };
    requestAnimationFrame(find);
  }, [plug, back]);

  const activePosition = useMemo(() => scenario?.positions.find((p) => p.symbol === selectedSymbol) ?? null, [scenario, selectedSymbol]);
  const activeStop = useMemo(() => {
    if (!scenario || !activePosition) return null;
    const closeSide: 'buy' | 'sell' = activePosition.side === 'long' ? 'sell' : 'buy';
    return (
      scenario.orders.find(
        (o) => o.symbol === activePosition.symbol && o.kind === 'stop' && o.reduceOnly && o.side === closeSide && o.triggerPrice !== null,
      ) ?? null
    );
  }, [scenario, activePosition]);
  const activeMarket = useMemo(
    () => scenario?.markets.find((m) => m.symbol === selectedSymbol) ?? scenario?.markets[0] ?? null,
    [scenario, selectedSymbol],
  );
  const activeLead = useMemo(
    () => scenario?.leadCandles.find((s) => s.symbol === selectedSymbol)?.candles ?? [],
    [scenario, selectedSymbol],
  );

  const handlePaste = (text: string) => {
    const trimmed = text.trim();
    if (!ADDRESS_RE.test(trimmed)) {
      setAddrWarn('Use only a public 0x address (42 characters). Never paste a private key or recovery words.');
      return;
    }
    setAddrWarn('');
    setAddressDraft(trimmed);
    void loadFromAddress(trimmed, false);
  };

  const showingTrade = activeTrade && !customLoaded ? activeTrade : null;
  const goBack = showingTrade && toTrades ? toTrades : back;
  const backName = goBack === back ? '← Home' : '← Activity';
  const titleLead = showingTrade
    ? `Your ${coinOf(showingTrade.market)} trade`
    : scenario?.source === 'recorded'
      ? scenario.title
      : scenario?.partialSearch
        ? ownAccount
          ? 'A costly ten minutes of yours'
          : 'A costly ten minutes'
        : ownAccount
          ? 'Your costliest ten minutes'
          : 'Costliest ten minutes';
  const windowLabel = scenario ? (result ? dateWindow(result.startMs, result.endMs) : dateTime(scenario.startMs)) : '';
  const addrSuffix = showingTrade ? '' : scenario?.address ? ` · ${shortAddr(scenario.address)}` : '';

  const allGaps = result ? result.gaps : (scenario?.gaps ?? []);

  const disclosureModal = infoOpen ? (
    <div
      className="rp-modal-back"
      role="dialog"
      aria-modal="true"
      aria-label="What is estimated"
      onClick={(e) => {
        if (e.target === e.currentTarget) setInfoOpen(false);
      }}
    >
      <div className="rp-modal float">
        <div className="rp-modal-head">
          <h2>What is estimated</h2>
          <button type="button" className="x" onClick={() => setInfoOpen(false)} aria-label="Close">
            ×
          </button>
        </div>
        <div className="rp-modal-body">
          <p className="rp-modal-note">
            Both versions start from the same positions at the opening mark and run through the same one-minute prices. Neither version
            touches any live account or copies later trades.
          </p>
          <p className="rp-modal-note">
            Simulated fills assume unlimited depth at the modeled bid or ask; actual slippage is unknown. Stops fill at the trigger within a
            modeled minute or at the opening quote after a gap.
          </p>
          {allGaps.length > 0 ? (
            <ul className="rp-modal-list">
              {allGaps.map((g, i) => (
                <li key={i}>{g}</li>
              ))}
            </ul>
          ) : null}

          {scenario ? (
            <div className="rp-modal-sec">
              <div className="rp-modal-sec-row">
                <div>
                  <b>Verify identical runs</b>
                  <small>Run the same decision twice to verify zero drift.</small>
                </div>
                <button
                  type="button"
                  className="press quiet"
                  disabled={running}
                  onClick={() => void runDecision(result ? lastDecision : null, result ? lastDecision : null)}
                >
                  {running ? 'Running…' : 'Prove identical'}
                </button>
              </div>
            </div>
          ) : null}

          {summaries.length > 0 ? (
            <form
              className="rp-modal-sec"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                void loadFromAddress(addressDraft, false);
              }}
            >
              <label className="rp-modal-field">
                <span>Try another public Hyperliquid address</span>
                <div className="rp-modal-input-row">
                  <input
                    type="text"
                    data-open=""
                    value={addressDraft}
                    placeholder="0x…"
                    autoCorrect="off"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    onPaste={(e) => {
                      e.preventDefault();
                      handlePaste(e.clipboardData.getData('text/plain'));
                    }}
                    onChange={(e) => {
                      const v = e.target.value;
                      setAddressDraft(v);
                      if (v && !/^(?:0|0x[0-9a-f]{0,40})$/i.test(v)) handlePaste(v);
                      else setAddrWarn('');
                    }}
                  />
                  <button type="submit" className="press quiet" disabled={lookingUp || running || !addressDraft.trim()}>
                    {lookingUp ? 'Finding…' : 'Load'}
                  </button>
                </div>
              </label>
              {addrWarn ? (
                <p className="down rp-sm" role="alert">
                  {addrWarn}
                </p>
              ) : null}
            </form>
          ) : null}
        </div>
      </div>
    </div>
  ) : null;

  const deskVisible = !phone && !!scenario && !result && !!replayPlug && !loading && !lookingUp;
  useEffect(() => {
    onDeskOpen?.(deskVisible);
    return () => onDeskOpen?.(false);
  }, [deskVisible, onDeskOpen]);

  // =========================================================================
  // DESKTOP PICK-A-DECISION: Real Summit Desk stays Desk, ONE quiet line above it
  // =========================================================================
  if (deskVisible && scenario && replayPlug) {
    const deskScreen = (
      <div className="rp-desk-screen">
        <header className="rp-desk-quiet">
          <div className="rp-quiet-left">
            <button type="button" className="back-to" onClick={goBack}>
              {backName}
            </button>
            <span className="rp-quiet-crumb">
              <b>{titleLead}</b> · {windowLabel}
              {addrSuffix}
            </span>
          </div>
          <div className="rp-desk-ask">
            <b>Change one decision. The next ten minutes are hidden.</b>
            <span className="dim">Simulation · Account untouched</span>
          </div>
          <button type="button" className="rp-link-quiet" onClick={() => setInfoOpen(true)}>
            What is estimated
          </button>
        </header>

        {error ? (
          <div className="rp-desk-err" role="alert">
            <span>{inOwnTime(error)}</span>
            <button type="button" className="rp-link-quiet" onClick={() => setError('')}>
              Dismiss
            </button>
          </div>
        ) : null}

        <div className="rp-desk-host" aria-label="Trade desk before the ten minutes unfold">
          <Suspense fallback={<div className="rp-state-msg">Opening the desk…</div>}>
            <Desktop
              key={scenario.id}
              plug={replayPlug}
              version={1}
              bolder={false}
              at={deskAt}
              here={handleDeskHere}
              leave={handleDeskLeave}
            />
          </Suspense>
        </div>
        {disclosureModal}
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(deskScreen, document.body) : deskScreen;
  }

  // =========================================================================
  // HOME / PHONE GLASS ROOM (Loading, Error, Picker, Phone T0, Race, Receipt)
  // =========================================================================
  const WrapPane = phone ? PhonePane : GlassPane;
  const wrapRadius = phone ? 14 : 12;

  return (
    <div className={phone ? 'rp-ph-room' : 'rp-glass-room'}>
      {/* One quiet room line */}
      <div className={phone ? 'rp-ph-top' : 'rp-quiet-top'}>
        <div className="rp-quiet-left">
          <button
            type="button"
            className="back-to"
            onClick={() => {
              lookupAbortRef.current?.abort();
              goBack();
            }}
          >
            {backName}
          </button>
          {!phone && scenario ? (
            <span className="rp-quiet-crumb">
              <b>{titleLead}</b> · {windowLabel}
              {addrSuffix}
            </span>
          ) : null}
          {phone && scenario ? (
            <span className="rp-quiet-crumb">
              {showingTrade || scenario.partialSearch ? (
                <>
                  <b>{titleLead}</b> · {windowLabel}
                </>
              ) : (
                windowLabel
              )}
            </span>
          ) : null}
        </div>
        {scenario ? (
          <button type="button" className="rp-link-quiet" onClick={() => setInfoOpen(true)}>
            What is estimated
          </button>
        ) : null}
      </div>

      {/* Loading / Looking up */}
      {lookingUp || loading ? (
        <WrapPane className="rp-state-pane" r={wrapRadius}>
          <div className="rp-state-inner" role="status">
            <h2>
              {lookingUp
                ? showingTrade
                  ? `Finding ten minutes of your ${coinOf(showingTrade.market)} trade…`
                  : 'Finding the costliest ten minutes…'
                : 'Opening replay…'}
            </h2>
            <p className="dim">
              {lookingUp && showProgress && lookupPhase
                ? lookupPhase
                : 'Checking positions, fills and one-minute prices across open markets.'}
            </p>
            {lookingUp && showProgress ? (
              <div className="rp-state-actions">
                <button type="button" className="press quiet" onClick={cancelLookup}>
                  Cancel
                </button>
              </div>
            ) : null}
          </div>
        </WrapPane>
      ) : error && !scenario ? (
        /* Too little history or unavailable trade: one honest sentence + explicit next step, never silent fallback */
        <WrapPane className="rp-state-pane" r={wrapRadius}>
          <div className="rp-state-inner">
            <p className="rp-state-sentence" role="alert">
              {inOwnTime(error)}
            </p>
            <div className="rp-state-actions">
              {showingTrade ? (
                <button
                  type="button"
                  className="press"
                  onClick={() => {
                    setClearedTradeKey(propTradeKey);
                  }}
                >
                  Open your costliest ten minutes
                </button>
              ) : summaries[0] ? (
                <button
                  type="button"
                  className="press"
                  onClick={() => {
                    const first = summaries[0];
                    if (first) void loadScenario(first.id);
                  }}
                >
                  Try a recorded session
                </button>
              ) : null}
              <button type="button" className="press quiet" onClick={back}>
                Back to Home
              </button>
              {!showingTrade && summaries.length > 0 ? (
                <button type="button" className="rp-link-quiet" onClick={() => setInfoOpen(true)}>
                  Try another public address
                </button>
              ) : null}
            </div>
          </div>
        </WrapPane>
      ) : !scenario ? (
        /* Direct visit with no own/read/copied account: paste any public Hyperliquid address or pick a recorded session */
        <WrapPane className="rp-state-pane" r={wrapRadius}>
          <div className="rp-picker">
            <h1>Live ten minutes twice</h1>
            <p className="dim">
              Paste any public Hyperliquid address to find its costliest ten minutes, change one decision, and watch both futures run
              through the same market.
            </p>
            <form
              className="rp-picker-form"
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                void loadFromAddress(addressDraft, false);
              }}
            >
              <input
                type="text"
                data-open=""
                aria-label="Paste any public Hyperliquid 0x address"
                placeholder="Paste public 0x address…"
                value={addressDraft}
                autoCorrect="off"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                onPaste={(e) => {
                  e.preventDefault();
                  handlePaste(e.clipboardData.getData('text/plain'));
                }}
                onChange={(e) => {
                  const v = e.target.value;
                  setAddressDraft(v);
                  if (v && !/^(?:0|0x[0-9a-f]{0,40})$/i.test(v)) handlePaste(v);
                  else setAddrWarn('');
                }}
              />
              <button type="submit" className="press" disabled={lookingUp || !addressDraft.trim()}>
                Read address
              </button>
            </form>
            {addrWarn ? (
              <p className="down rp-sm" role="alert">
                {addrWarn}
              </p>
            ) : null}
            {summaries.length > 0 ? (
              <div className="rp-picker-recorded">
                <span className="dim rp-sm">Or try a recorded session</span>
                <div className="rp-picker-list">
                  {summaries.map((s) => (
                    <button key={s.id} type="button" className="press quiet" onClick={() => void loadScenario(s.id)}>
                      {s.title}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </WrapPane>
      ) : result ? (
        /* Race & Receipt inside Home / Phone Night liquid glass */
        <OutcomeView
          phone={phone}
          ownAccount={ownAccount}
          scenario={scenario}
          result={result}
          lastDecision={lastDecision}
          running={running}
          recorded={fromDesk}
          settled={returned != null}
          onOwn={ownAccount || ownAddress || phone ? undefined : toOwn}
          onTryAgain={handed ? () => history.back() : returned ? () => leave?.({ room: 'desk', part: returned.id }) : () => setResult(null)}
        />
      ) : (
        /* Phone Pick-a-Decision (before running) inside ui/phone Night liquid glass */
        <div className="rp-ph-stack">
          <PhonePane className="rp-ph-pane" r={14}>
            <div className="rp-eyebrow">{titleLead}</div>
            <h1 className="rp-ph-sent">Change one decision. The next ten minutes are hidden.</h1>
            {activeMarket ? (
              <T0CandleChart
                symbol={activeMarket.symbol}
                leadCandles={activeLead}
                position={activePosition}
                markPrice={activeMarket.markPrice}
                startMs={scenario.startMs}
              />
            ) : null}
            {activePosition ? (
              <div className="rp-ph-pos">
                <div className="rp-ph-pos-top">
                  <span className="rp-ph-mkt-id">
                    <Face of={coinOf(activePosition.symbol)} />
                    <b className={activePosition.side === 'long' ? 'up' : 'down'}>
                      {activePosition.side === 'long' ? 'Long' : 'Short'} {quantity(activePosition.size)} {coinOf(activePosition.symbol)}
                    </b>
                  </span>
                  <span className="dim rp-sm">
                    {activePosition.leverage}× {activePosition.marginMode} · {clock(scenario.startMs)}
                  </span>
                </div>
                <div className="rp-ph-pair" style={{ paddingTop: 8 }}>
                  <div>
                    <div className="dim rp-sm">Entry / Mark</div>
                    <div className="rp-pair-val">
                      {px(activePosition.entryPrice)} / {px(activePosition.markPrice)}
                    </div>
                  </div>
                  <div>
                    <div className="dim rp-sm">Open P&amp;L</div>
                    <div className={`rp-pair-val ${deltaTone(activePosition.unrealisedPnl)}`}>
                      {signedUsd(activePosition.unrealisedPnl)}
                    </div>
                  </div>
                  {activeStop?.triggerPrice ? (
                    <div>
                      <div className="dim rp-sm">Stop</div>
                      <div className="rp-pair-val">{px(activeStop.triggerPrice)}</div>
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}
          </PhonePane>

          {scenario.positions.length > 1 ? (
            <div className="rp-ph-swipe" role="tablist" aria-label="Open positions">
              {scenario.positions.map((p) => (
                <button
                  key={p.symbol}
                  type="button"
                  role="tab"
                  className="rp-ph-chip"
                  aria-selected={selectedSymbol === p.symbol}
                  onClick={() => setSelectedSymbol(p.symbol)}
                >
                  <Face of={coinOf(p.symbol)} />
                  <span className="rp-chip-sym">{coinOf(p.symbol)}</span>
                  <span className={deltaTone(p.unrealisedPnl)}>{signedUsd(p.unrealisedPnl)}</span>
                </button>
              ))}
            </div>
          ) : null}

          <PhonePane className="rp-ph-pane" r={14}>
            <MobileTicket
              key={`${scenario.id}:${selectedSymbol}`}
              scenario={scenario}
              selectedSymbol={selectedSymbol}
              running={running}
              onSelectSymbol={setSelectedSymbol}
              onRun={(d) => void runDecision(d, null)}
            />
          </PhonePane>
        </div>
      )}

      {disclosureModal}
    </div>
  );
}

export default ReplayRoom;
