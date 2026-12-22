import { useMemo, useState, useSyncExternalStore } from 'react';
import { Button } from '@intafaced/ui/lit';
import { TRADING_SESSION_HOURS } from '@intafaced/contracts/protocol-trading-session';
import { isHiddenPath } from '../../../app/feature-registry';
import { parseAmount } from '../../../shared/money';
import { useEventListener, useNow } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { clockTime, stamp } from '../../../shared/time';
import { WalletAccountLink } from '../../protocol';
import { sessionLine } from './session-signer';
import { sessionTabs } from './session-tabs';
import { venueCopy } from './venue-copy';
import { useVenueAccount } from './VenueKit';
import { notRunningText, useDeskSessionHere, useSessionStart, type DeskSession } from './VenueSession';

const LAST_STRETCH_MS = 15 * 60_000;
const LOOK_AGAIN_MS = 15_000;
const putOff = new Set<string>();

export function SessionOffer() {
  const desk = useDeskSessionHere();
  return desk?.owner && desk.session.on && desk.session.read ? <Offer session={desk.session} owner={desk.owner} /> : null;
}

function Offer({ session, owner }: { session: DeskSession; owner: string }) {
  const { t } = venueCopy.useCopy();
  const { timeZone } = usePreferences();
  const { start, busy, said, unconnected } = useSessionStart(session, owner);
  const [, setNotNow] = useState<string | null>(null);
  const line = sessionLine(session.current, session.held);
  const endsAt = line.line === 'live' ? line.validUntil : null;
  const now = useNow(endsAt ? LOOK_AGAIN_MS : null);
  const answer = said ? (
    <p role={said.tone} className={said.tone === 'alert' ? 'lt-refusal' : 'lt-note'} data-testid="venue-session-said">
      {said.text}
    </p>
  ) : null;
  const connect = unconnected ? <WalletAccountLink address={owner} href={isHiddenPath('/wallet/venue') ? null : '/wallet/venue'} /> : null;
  if (line.line === 'live') {
    const id = session.current?.sessionId ?? '';
    const left = endsAt ? Date.parse(endsAt) - now : Number.POSITIVE_INFINITY;
    if (!endsAt || left <= 0 || left > LAST_STRETCH_MS || putOff.has(id)) return null;
    return (
      <section className="pdt-session" aria-label={t('Session title')} data-testid="venue-session-ending">
        <p role="status" className="lt-note">
          {t('Session ends at', { time: clockTime(endsAt, timeZone) })}
        </p>
        <div className="pdt-session-keys">
          <Button size="sm" disabled={busy !== null} onClick={() => void start()} data-testid="venue-session-renew">
            {busy === 'start' ? t('Session starting') : t('Session start new')}
          </Button>
          <Button
            tone="quiet"
            size="sm"
            onClick={() => {
              putOff.add(id);
              setNotNow(id);
            }}
          >
            {t('Session not now')}
          </Button>
        </div>
        {answer}
        {connect}
      </section>
    );
  }
  const { replaces } = session;
  return (
    <section className="pdt-session" aria-label={t('Session title')} data-testid="venue-session">
      <p role="status" className="lt-note" data-testid="venue-session-line" data-session={line.line}>
        {line.line === 'none'
          ? t('Session offer', { count: TRADING_SESSION_HOURS })
          : `${line.line === 'elsewhere' ? t('Session left this tab') : notRunningText(line.line, session.current, t)} ${t('Session offer', { count: TRADING_SESSION_HOURS })}`}
      </p>
      <Button size="sm" disabled={busy !== null} onClick={() => void start()} data-testid="venue-session-start">
        {busy === 'start' ? t('Session starting') : t('Session start')}
      </Button>
      {replaces ? (
        <p role="status" className="lt-note" data-testid="venue-session-replaces" data-started-in={replaces.startedIn}>
          {t(replaces.startedIn === 'another_sign_in' ? 'Session start replaces other' : 'Session start replaces here', {
            time: stamp(replaces.startedAt, timeZone),
          })}
        </p>
      ) : null}
      {answer}
      {connect}
    </section>
  );
}

export function SessionLeaveGuard() {
  const desk = useDeskSessionHere();
  const key = desk?.session.signing.live;
  return desk?.owner && key ? <LeaveGuard owner={desk.owner} address={key.address} /> : null;
}

const asksFirst = (event: BeforeUnloadEvent) => {
  event.preventDefault();
  event.returnValue = '';
};

function LeaveGuard({ owner, address }: { owner: string; address: string }) {
  const tabs = useMemo(() => sessionTabs(address), [address]);
  const only = useSyncExternalStore(tabs.subscribe, tabs.onlyThisTab, () => true);
  const { positions, openOrders } = useVenueAccount(owner, { positions: true });
  const holds = (positions.data?.value ?? []).some((one) => parseAmount(one.size) !== 0n) || (openOrders.data?.value.length ?? 0) > 0;
  useEventListener<BeforeUnloadEvent>(only && holds ? window : null, 'beforeunload', asksFirst);
  return null;
}
