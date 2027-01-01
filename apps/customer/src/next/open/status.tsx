/** Whether INTAFACED works right now. Our door measures it (`services/svc-edge/src/platform-status.ts`); this page adds nothing but the one thing that door can't say: that it doesn't answer. */
import {
  PLATFORM_STATUS_PATH,
  platformStatusSchema,
  type PlatformPartStatus,
  type PlatformStatus,
} from '@intafaced/contracts/platform-status';
import { useEffect, useState, type JSX } from 'react';
import { clockTime, dayDate } from '../../shared/time';
import { PART, STATE, whyOf } from './status-words.ts';

const EVERY_MS = 15_000;
/** One answer that got lost says nothing. After this long without one, what stands here is no longer about now. */
const WORTH_MS = 50_000;

type Now =
  | { readonly is: 'asking' }
  | { readonly is: 'known'; readonly status: PlatformStatus }
  | { readonly is: 'no answer'; readonly offline: boolean };

async function ask(): Promise<PlatformStatus | null> {
  try {
    const answer = await fetch(PLATFORM_STATUS_PATH, { cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    return answer.ok ? platformStatusSchema.parse(await answer.json()) : null;
  } catch {
    return null;
  }
}
/** Asks as long as somebody looks, and at once when they come back to the page. */
function useStatus(): Now {
  const [now, set] = useState<Now>({ is: 'asking' });
  useEffect(() => {
    let ended = false,
      asking = false,
      heard: number | null = null;
    const look = async (): Promise<void> => {
      if (asking || document.hidden) return;
      asking = true;
      const status = await ask();
      asking = false;
      if (ended) return;
      if (status) {
        heard = performance.now();
        set({ is: 'known', status });
      } else if (heard === null || performance.now() - heard > WORTH_MS) set({ is: 'no answer', offline: !navigator.onLine });
    };
    const again = (): void => void look();
    again();
    const timer = setInterval(again, EVERY_MS);
    document.addEventListener('visibilitychange', again);
    addEventListener('online', again);
    return () => {
      ended = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      removeEventListener('online', again);
    };
  }, []);
  return now;
}

/** The whole of it in one line. It says "everything" only when each part was measured and works. */
export function verdictOf(parts: readonly PlatformPartStatus[]): string {
  const wrong = parts.filter((one) => one.why !== null),
    only = wrong.length === 1 ? wrong[0]! : null;
  if (parts.length > 0 && parts.every((one) => one.state === 'works')) return 'Everything works';
  if (only) return ONLY[only.part];
  if (parts.length > 0 && parts.every((one) => one.state === 'down')) return 'Nothing works right now';
  return wrong.length > 0 ? 'Some things don’t work right now' : 'We can’t tell about everything';
}
const ONLY: Readonly<Record<PlatformPartStatus['part'], string>> = {
  account: 'Signing in has a problem',
  trading: 'Trading has a problem',
  moves: 'Deposits and withdrawals have a problem',
  alerts: 'Alerts have a problem',
};

const moment = (at: string): string => `${dayDate(at)}, ${clockTime(at)}`;

function Row({ one }: { one: PlatformPartStatus }): JSX.Element {
  const why = whyOf(one.part, one.why);
  return (
    <li data-state={one.state}>
      <div>
        <strong>{PART[one.part].name}</strong>
        <span>{PART[one.part].is}</span>
      </div>
      <b>{STATE[one.state]}</b>
      {why && (
        <p>
          <span>{why}</span>
          {one.since && (
            <small>
              <span>Since</span> <time dateTime={one.since}>{moment(one.since)}</time>
            </small>
          )}
        </p>
      )}
    </li>
  );
}

export function Status(): JSX.Element {
  const now = useStatus();
  if (now.is === 'asking') return <h1>Checking…</h1>;
  if (now.is === 'no answer')
    return (
      <article>
        <h1 role="status">{now.offline ? 'You’re offline' : 'INTAFACED doesn’t answer'}</h1>
        <p className="mn-opens">
          {now.offline
            ? 'Nothing can be checked without a connection.'
            : 'It may be us or your connection. A stop that lies at the exchange doesn’t need us. Don’t send an order or a payment again before you have seen what became of it.'}
        </p>
        <p className="op-when">This page asks again by itself.</p>
      </article>
    );
  const { parts } = now.status,
    checked = parts.flatMap((one) => one.checkedAt ?? []).sort()[0];
  return (
    <article>
      <h1 role="status">{verdictOf(parts)}</h1>
      {checked && (
        <p className="op-when">
          <span>Checked at</span> <time dateTime={checked}>{clockTime(checked, undefined, { seconds: true })}</time>
        </p>
      )}
      <ul className="op-parts">
        {parts.map((one) => (
          <Row key={one.part} one={one} />
        ))}
      </ul>
      <section>
        <h2>How this is checked</h2>
        <p>Every 30 seconds our servers ask each part whether it works, and the exchange for its prices. Nobody sets this page by hand.</p>
        <p>We send no money to try it. Whether one payment of yours arrived stands in Activity, not here.</p>
      </section>
    </article>
  );
}
