'use client';
import { useState } from 'react';
import { useHydrated, useInterval } from '@/lib/hooks/use-outside';
import { founderName, useFounderOwners } from './founder-names';

const TIME = new Intl.DateTimeFormat('en-GB', { timeStyle: 'short' });
const WARN_MS = 10 * 60_000;
function sessionStatus(expiresAt: string, now: number | null): { text: string; warning: boolean; expired?: boolean } | null {
  if (now === null) return null;
  const left = Date.parse(expiresAt) - now;
  if (!Number.isFinite(left)) return null;
  if (left <= 0) return { text: 'Session ended: sign in again', warning: true, expired: true };
  if (left <= WARN_MS) return { text: `Session ends in ${Math.max(1, Math.ceil(left / 60_000))} min — save your work`, warning: true };
  return { text: `Session ends ${TIME.format(new Date(expiresAt))}`, warning: false };
}

export function FounderSessionBar({ csrf, userId, expiresAt }: { csrf: string; userId: string; expiresAt: string }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const hydrated = useHydrated();
  const [openedAt] = useState(() => Date.now());
  const [tick, setTick] = useState<number | null>(null);
  const now = hydrated ? (tick ?? openedAt) : null;
  const owners = useFounderOwners();
  useInterval(() => setTick(Date.now()), 20_000);
  const status = sessionStatus(expiresAt, now);
  return (
    <div className="adm-session">
      <span title={userId}>{founderName(owners, userId)}</span>
      {status && (
        <small className={status.warning ? 'adm-session-note is-warning' : 'adm-session-note'} role={status.warning ? 'status' : undefined}>
          {status.expired ? <a href="/login">{status.text}</a> : status.text}
        </small>
      )}
      <button
        type="button"
        className="adm-quiet-button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const response = await fetch('/api/session', { method: 'DELETE', headers: { 'x-intafaced-csrf': csrf } });
            if (!response.ok) {
              setMessage('Sign-out could not be confirmed. Try again.');
              return;
            }
            window.location.assign('/login');
          } catch {
            setMessage('Connection unavailable. Try again.');
          } finally {
            setBusy(false);
          }
        }}
      >
        Sign out
      </button>
      {message && <span role="alert">{message}</span>}
    </div>
  );
}
