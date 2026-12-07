import { useRef, useState } from 'react';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { useSession } from '../session';
import { held, useResource } from '../../shared/resource';
import { useInterval, useTimeout } from '../../shared/outside';
import { Failure, Loading } from './kit-parts';
import { verificationAttemptsCopy as copy } from './verification-attempts-copy';
import { IDENTITY_KYC_ATTEMPTS_READ } from '@intafaced/contracts/identity-kyc-procedures';

type AttemptsRead = ProcedureOutput<typeof IDENTITY_KYC_ATTEMPTS_READ>;

/**
 * Where the person stands against the owner's limit on rejected requests (I-kyc-compliance-10), read for the request
 * form. `recordsKey` is the page's status read, plus a count of such refusals, so a decision or a refusal reads the
 * standing again; `null` while the form shows no standing. A re-read keeps the last known lock, so the form never opens
 * while a lockout is only being read again. `locked` turns off on its own when the lockout ends.
 */
export function useVerificationLock(recordsKey: string | null) {
  const { api, userId } = useSession();
  const { resource, reload } = useResource(
    (signal) => (recordsKey === null ? held<AttemptsRead>() : api.call(IDENTITY_KYC_ATTEMPTS_READ, undefined, { signal })),
    `verification-attempts:${userId}:${recordsKey}`,
  );
  const lastLockedUntil = useRef<string | null>(null);
  if (recordsKey === null) lastLockedUntil.current = null;
  else if (resource.status === 'ready') lastLockedUntil.current = resource.data.lockedUntil;
  const lockedUntil = lastLockedUntil.current;
  const left = lockedUntil ? Date.parse(lockedUntil) - Date.now() : 0;
  const [, setEnded] = useState(0);
  useTimeout(() => setEnded((n) => n + 1), left > 0 ? left : null, lockedUntil);
  return { resource, reload, lockedUntil, locked: Math.ceil(left / 1000) > 0 };
}
export type VerificationLock = ReturnType<typeof useVerificationLock>;

/**
 * I-kyc-compliance-10 (J-identity-08 #4): the standing from `useVerificationLock`, on the request form. No limit set says
 * so. At the cap it counts down the seconds left, and the page holds the form; the service refuses a request there on
 * its own (`kyc.attempts_exhausted`). The countdown is not a live region: a screen reader would read it every second.
 */
export function VerificationAttempts({ attempts }: { attempts: VerificationLock }) {
  const { t, Copy } = copy.useCopy();
  const hours = (n: number) => (n === 1 ? t('hourOne') : t('hoursMany', { n: String(n) }));
  const { resource, reload, lockedUntil } = attempts;
  const [, setTick] = useState(0);
  const seconds = lockedUntil ? Math.ceil((Date.parse(lockedUntil) - Date.now()) / 1000) : 0;
  const locked = seconds > 0;
  useInterval(() => setTick((n) => n + 1), locked ? 1000 : null);
  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed')
    return (
      <div className="lt-stack" data-testid="verification__attempts" data-state="unread">
        <h3>
          <Copy k="failedTitle" />
        </h3>
        <Failure result={resource.failure} retry={reload} />
      </div>
    );
  const { limit, denialsInWindow } = resource.data;
  return (
    <div className="lt-stack" data-testid="verification__attempts" data-state={!limit ? 'unset' : locked ? 'locked' : 'open'}>
      <h3>
        <Copy k="title" />
      </h3>
      {!limit ? (
        <p className="lt-muted">
          <Copy k="unset" />
        </p>
      ) : locked ? (
        <>
          <p data-testid="verification__attempts-locked" data-locked-until={lockedUntil}>
            <Copy k="locked" params={{ seconds: String(seconds) }} />
          </p>
          <p className="lt-muted">
            <Copy k="lockedHelp" />
          </p>
        </>
      ) : (
        <p className="lt-muted">
          <Copy
            k="standing"
            params={{
              count: String(denialsInWindow ?? 0),
              max: String(limit.maxDenials),
              window: hours(limit.windowHours),
              lockout: hours(limit.lockoutHours),
            }}
          />
        </p>
      )}
    </div>
  );
}
