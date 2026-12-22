import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { uiCopy } from '../../../shared/ui-copy';
import {
  bindLiveKey,
  createTradingSessionApi,
  heldKey,
  joinLiveSession,
  keyFor,
  useConnectWallet,
  usePolled,
  useWallet,
  WalletAccountLink,
  type HeldKey,
} from '../../protocol';
import { isHiddenPath } from '../../../app/feature-registry';
import { useWhenSet } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { useSession } from '../../session';
import { venueCopy } from './venue-copy';
import { VENUE_POLL_MS } from './poll';
import { useVenueApi } from './venue-words';
import { Fold } from '../screen/futures/Fold';
import { DeskSigningContext, SESSION_KEY_GONE, SESSION_NEEDED, type ActionResult } from './VenueKit';
import { sessionLine, startSession, type SessionLine, type SessionSigning, type SessionStartResult } from './session-signer';
import { preparedAnswerSchema, walletTypedData, type VenueUp } from '../venue-api';

export function useDeskSession(owner: string | null, status: VenueUp) {
  const { api, userId } = useSession();
  const tradesSignedBy = status.tradesSignedBy ?? 'owner_wallet';
  const on = tradesSignedBy === 'session_key' && owner !== null && userId !== null;
  const sessions = useMemo(() => createTradingSessionApi(api), [api]);
  const [held, setHeld] = useState<HeldKey | null>(() => (userId ? heldKey(userId) : null));
  const inFlight = useRef(false);
  const [busy, setBusy] = useState<'start' | 'end' | null>(null);
  const read = usePolled(
    async (signal) => {
      if (!on || !owner) return null;
      const answer = await sessions.session(owner, signal);
      if (answer.ok && userId) {
        const kept = heldKey(userId);
        const next = bindLiveKey(userId, answer.data.current, kept) ?? (await joinLiveSession(userId, answer.data.current, kept));
        if (next && !signal.aborted) setHeld(next);
      }
      return answer;
    },
    `venue-session:${userId ?? ''}:${owner ?? ''}:${on ? 'on' : 'off'}`,
    VENUE_POLL_MS,
  );
  const current = read.data?.current ?? null;
  const live = on && read.data && keyFor(current, held) === 'use' ? held : null;
  const signing: SessionSigning = useMemo(() => ({ tradesSignedBy, live }), [tradesSignedBy, live]);
  const replaces = read.data?.next?.replaces ?? null;
  return {
    on,
    read: read.data !== null,
    failure: read.failure,
    current,
    replaces,
    held,
    setHeld,
    reload: read.reload,
    signing,
    sessions,
    userId,
    inFlight,
    busy,
    setBusy,
  };
}
export type DeskSession = ReturnType<typeof useDeskSession>;

const DeskSessionContext = createContext<{ session: DeskSession; owner: string | null; status: VenueUp } | null>(null);

export function DeskSessionProvider({ owner, status, children }: { owner: string | null; status: VenueUp; children: ReactNode }) {
  const session = useDeskSession(owner, status);
  return (
    <DeskSessionScope session={session} owner={owner} status={status}>
      {children}
    </DeskSessionScope>
  );
}

export function DeskSessionScope({
  session,
  owner,
  status,
  children,
}: {
  session: DeskSession;
  owner: string | null;
  status: VenueUp;
  children: ReactNode;
}) {
  const value = useMemo(() => ({ session, owner, status }), [session, owner, status]);
  return (
    <DeskSessionContext.Provider value={value}>
      <DeskSigningContext.Provider value={session.signing}>{children}</DeskSigningContext.Provider>
    </DeskSessionContext.Provider>
  );
}

export const useDeskSessionHere = () => useContext(DeskSessionContext);

export function DeskSessionLine({ folded = false }: { folded?: boolean }) {
  const desk = useContext(DeskSessionContext);
  return desk?.owner ? <VenueSessionPanel session={desk.session} owner={desk.owner} status={desk.status} folded={folded} /> : null;
}

export const useDeskStatus = (): VenueUp | null => useContext(DeskSessionContext)?.status ?? null;

export function useSessionWanted(code: string | undefined): boolean {
  const desk = useContext(DeskSessionContext);
  return code === SESSION_NEEDED && Boolean(desk?.owner) && desk?.session.on === true && desk.session.signing.live === null;
}

export function useSessionFirst(): boolean {
  return useSessionWanted(SESSION_NEEDED);
}

const sessionOver = (code: string | undefined) =>
  code === SESSION_NEEDED || code === SESSION_KEY_GONE || code === 'trade.venue_session_signed_out';

export function useSessionRefused(): (answer: ActionResult) => boolean {
  const desk = useContext(DeskSessionContext);
  return (answer) => {
    if (!desk?.owner || !desk.session.on || answer.kind !== 'refused' || !sessionOver(answer.code)) return false;
    desk.session.reload();
    return true;
  };
}

export function SessionFirst() {
  const { t } = venueCopy.useCopy();
  const desk = useContext(DeskSessionContext);
  const needed = useSessionFirst();
  const [startedHere, setStartedHere] = useState(false);
  const takesFocus = useCallback((el: HTMLParagraphElement | null) => el?.focus(), []);
  if (!needed)
    return startedHere ? (
      <p role="status" tabIndex={-1} ref={takesFocus} data-testid="venue-session-ready">
        {t('Session ready')}
      </p>
    ) : null;
  return desk?.owner ? (
    <div data-testid="venue-session-here">
      <VenueSessionPanel
        session={desk.session}
        owner={desk.owner}
        status={desk.status}
        startOnly
        onStart={(result) => setStartedHere(result.kind === 'joined' || (result.kind === 'sent' && result.answer !== 'refused'))}
      />
    </div>
  ) : null;
}

export function SessionFirstSheet({ onLive, onClose }: { onLive: () => void; onClose: () => void }) {
  const { t } = venueCopy.useCopy();
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  useWhenSet(useSessionFirst() ? null : true, onLive);
  return (
    <Sheet open title={t('Session ask')} onClose={onClose} closeLabel={ui('closeDialog')} closeLang={uiLanguage('closeDialog')}>
      <SessionFirst />
    </Sheet>
  );
}

export function SessionStartHere({ code, onLive }: { code: string | undefined; onLive?: () => void }) {
  const desk = useContext(DeskSessionContext);
  const [startedHere, setStartedHere] = useState(false);
  const live = Boolean(desk?.session.signing.live);
  useWhenSet(startedHere && live ? true : null, () => {
    setStartedHere(false);
    onLive?.();
  });
  if (code !== SESSION_NEEDED || !desk?.owner) return null;
  return (
    <div data-testid="venue-session-here">
      <VenueSessionPanel
        session={desk.session}
        owner={desk.owner}
        status={desk.status}
        startOnly
        onStart={(result) => setStartedHere(result.kind === 'joined' || (result.kind === 'sent' && result.answer === 'accepted'))}
      />
    </div>
  );
}

export function useSessionStart(session: DeskSession, owner: string, onStart?: (result: SessionStartResult) => void) {
  const { t } = venueCopy.useCopy();
  const wallet = useWallet();
  const connect = useConnectWallet(wallet.sign);
  const venue = useVenueApi();
  const [said, setSaid] = useState<{ tone: 'status' | 'alert'; text: string } | null>(null);
  const [unconnected, setUnconnected] = useState(false);
  const { inFlight, busy, setBusy } = session;

  async function once(kind: 'start' | 'end', work: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(kind);
    setSaid(null);
    setUnconnected(false);
    try {
      await work();
    } catch {
      setSaid({ tone: 'alert', text: t('Session start failed') });
    } finally {
      inFlight.current = false;
      setBusy(null);
      session.reload();
    }
  }

  const start = () =>
    once('start', async () => {
      if (!session.userId) return;
      const result = await startSession({
        sessions: session.sessions,
        submit: venue.submit,
        sign: (typedData) => wallet.sign({ kind: 'typedData', typedData }),
        connect,
        userId: session.userId,
        owner,
        current: session.current,
        held: session.held,
        hold: session.setHeld,
        forget: () => session.setHeld(null),
      });
      setSaid(startWords(result, t));
      setUnconnected(result.kind === 'unconnected');
      onStart?.(result);
    });

  return { wallet, venue, once, start, busy, said, setSaid, unconnected };
}

export function VenueSessionPanel({
  session,
  owner,
  status,
  startOnly = false,
  standing = false,
  folded = false,
  onStart,
}: {
  session: DeskSession;
  owner: string;
  status: VenueUp;
  startOnly?: boolean;
  standing?: boolean;
  folded?: boolean;
  onStart?: (result: SessionStartResult) => void;
}) {
  const { t } = venueCopy.useCopy();
  const { timeZone } = usePreferences();
  const { wallet, venue, once, start, busy, said, setSaid, unconnected } = useSessionStart(session, owner, onStart);
  if (!session.on || !session.userId) return null;
  const line = session.read ? sessionLine(session.current, session.held) : null;

  const at = (iso: string) => stamp(iso, timeZone);
  const replaces = line?.offer === 'start' ? session.replaces : null;

  const lineText = (): string | null => {
    if (!line) return null;
    if (line.line !== 'live') return notRunningText(line.line, session.current, t);
    return line.validUntil ? t('Session line live', { time: at(line.validUntil) }) : t('Session line live open');
  };

  const end = () =>
    once('end', async () => {
      const ending = await session.sessions.end(owner);
      if (!ending.ok) return setSaid({ tone: 'alert', text: t('Session start refused', { detail: ending.message }) });
      const parsed = preparedAnswerSchema.safeParse(ending.data);
      if (!parsed.success) return setSaid({ tone: 'alert', text: t('Session start failed') });
      const p = parsed.data.prepared;
      let signature = { digest: p.digest, signature: '0x', signedBy: owner };
      if (!parsed.data.signed) {
        const signed = await wallet.sign({ kind: 'typedData', typedData: walletTypedData(p.typedData) });
        if (signed.status === 'rejected') return;
        if (signed.status !== 'signed')
          return setSaid({ tone: 'alert', text: t('Session wallet failed', { detail: signed.status === 'failed' ? signed.message : '' }) });
        signature = { digest: p.digest, signature: signed.signature, signedBy: owner };
      }
      const sent = await venue.submit(parsed.data.actionKey, signature);
      if (!sent.ok && sent.reason !== 'uncertain') setSaid({ tone: 'alert', text: t('Session start refused', { detail: sent.message }) });
    });

  const why = t('Session why', { venue: status.venue.displayName });
  const live = folded && line?.line === 'live' ? line : null;
  const body = (
    <>
      {line ? (
        <p role={live ? undefined : 'status'} data-testid={live ? undefined : 'venue-session-line'} data-session={line.line}>
          {lineText()}
          {line.line === 'live' && (standing || folded) ? ` ${t('Session keeps')}` : null}
        </p>
      ) : startOnly ? (
        <p role="status" data-testid="venue-session-line" data-session="unread">
          {session.failure ? t('Session unread', { detail: session.failure.message }) : t('Session reading')}
        </p>
      ) : null}
      {replaces ? (
        <p role="status" data-testid="venue-session-replaces" data-started-in={replaces.startedIn}>
          {t(replaces.startedIn === 'another_sign_in' ? 'Session start replaces other' : 'Session start replaces here', {
            time: at(replaces.startedAt),
          })}
        </p>
      ) : null}
      {said?.tone === 'alert' ? (
        <p role="alert" className="lt-refusal" data-testid="venue-session-said">
          {said.text}
        </p>
      ) : said ? (
        <p role="status" data-testid="venue-session-said">
          {said.text}
        </p>
      ) : null}
      {unconnected ? <WalletAccountLink address={owner} href={isHiddenPath('/wallet/venue') ? null : '/wallet/venue'} /> : null}
      {startOnly && !line && session.failure ? (
        <div className="lt-actions">
          <Button tone="secondary" onClick={() => session.reload()}>
            {t('Session read again')}
          </Button>
        </div>
      ) : null}
      {line && !(startOnly && line.offer === 'end') ? (
        <div className="lt-actions">
          {line.offer === 'start' ? (
            <Button
              tone={standing || folded ? 'secondary' : 'primary'}
              size={folded ? 'sm' : undefined}
              disabled={busy !== null}
              onClick={() => void start()}
              data-testid="venue-session-start"
            >
              {busy === 'start' ? t('Session starting') : t('Session start')}
            </Button>
          ) : (
            <Button
              tone="secondary"
              size={folded ? 'sm' : undefined}
              disabled={busy !== null}
              onClick={() => void end()}
              data-testid="venue-session-end"
            >
              {busy === 'end' ? t('Session ending') : t('Session end')}
            </Button>
          )}
        </div>
      ) : null}
    </>
  );
  if (folded)
    return (
      <Fold
        name={t('Session title')}
        aside={
          live ? (
            <small role="status" data-testid="venue-session-line" data-session="live">
              {live.validUntil ? t('Session on until', { time: at(live.validUntil) }) : t('Session on')}
            </small>
          ) : null
        }
        open={line !== null && live === null}
        data-testid="venue-session"
      >
        {body}
        <p className="ac-note">{why}</p>
      </Fold>
    );
  return (
    <section className="lt-stack" aria-label={t('Session title')} data-testid="venue-session">
      <h2>{t('Session title')}</h2>
      <p className="lt-hint">{why}</p>
      {body}
    </section>
  );
}

export function ApproveDeskSheet({ onClose, ...panel }: { session: DeskSession; owner: string; status: VenueUp; onClose: () => void }) {
  const { t } = venueCopy.useCopy();
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  return (
    <Sheet open title={t('Session ask')} onClose={onClose} closeLabel={ui('closeDialog')} closeLang={uiLanguage('closeDialog')}>
      <VenueSessionPanel {...panel} />
    </Sheet>
  );
}

export function notRunningText(
  line: Exclude<SessionLine['line'], 'live'>,
  current: DeskSession['current'],
  t: ReturnType<typeof venueCopy.useCopy>['t'],
): string {
  if (line !== 'refused') return t(`Session line ${line}`);
  const detail = current?.refusal?.detail;
  return detail ? t('Session line refused', { detail }) : t('Session refused no detail');
}

function startWords(
  result: SessionStartResult,
  t: ReturnType<typeof venueCopy.useCopy>['t'],
): { tone: 'status' | 'alert'; text: string } | null {
  switch (result.kind) {
    case 'joined':
      return null;
    case 'sent':
      if (result.answer === 'accepted') return null;
      if (result.answer === 'unknown') return { tone: 'status', text: t('Session unknown') };
      return { tone: 'alert', text: result.detail ? t('Session line refused', { detail: result.detail }) : t('Session refused no detail') };
    case 'refused':
      return { tone: 'alert', text: result.message ? t('Session start refused', { detail: result.message }) : t('Session start failed') };
    case 'unconnected':
      return result.detail
        ? { tone: 'alert', text: t('Session start refused', { detail: result.detail }) }
        : { tone: 'status', text: t('Session connect declined') };
    case 'rejected':
      return { tone: 'status', text: t('Session rejected') };
    case 'wallet_failed':
      return { tone: 'alert', text: t('Session wallet failed', { detail: result.message }) };
  }
}
