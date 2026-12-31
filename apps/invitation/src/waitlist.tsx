import React, { useEffect, useRef, useState } from 'react';
import { HaloInput } from './components/halo-input';
import { HaloField, HaloFieldLabel, HaloFieldContent, HaloFieldDescription } from './components/halo-field';
import { PrimaryMetal } from './components/primary-metal';
import { LivingBackdrop } from './components/living-backdrop';
import { mutate } from '@outreach/transport';
import heroPhone from './vendored/assets/images/outreach/graphite-fins-phone.webp';
import lockupBar from '../public/brand/lockup-topbar.svg';
import './waitlist.css';

type Refusal = { code: string; message: string };

const REFUSAL_COPY: Record<string, string> = {
  'waitlist.invalid': 'Check the email address and try again.',
  'waitlist.unknown_referrer': 'That invitation code is not on the waitlist. Check the link you were sent, or join without it.',
  'waitlist.unbuilt': 'The waitlist is not connected on this site yet.',
  'flag.waitlist.enabled.disabled': 'The waitlist is closed right now.',
  'flag.waitlist.enabled.drop_pending': 'The waitlist has not opened yet.',
  'flag.referral.queue.disabled': 'Invitation codes are switched off right now. You can join without one.',
  'flag.referral.queue.drop_pending': 'Invitation codes are not open yet. You can join without one.',
};

const REASON_COPY: Record<string, string> = {
  unreachable: 'The waitlist could not be reached. Check your connection and try again.',
  not_routed: 'The waitlist is not connected on this site yet.',
  not_mounted: 'The waitlist is not connected on this site yet.',
};

function refusalText(refusal: Refusal): string {
  return (
    REFUSAL_COPY[refusal.code] ??
    REASON_COPY[refusal.code] ??
    `The waitlist could not answer (${refusal.code || 'no reason given'}). Try again in a moment.`
  );
}

async function enroll(input: { email: string; referralCode?: string }): Promise<void> {
  const out = await mutate('identity', 'waitlist.enroll', input);
  if (out.ok) return;
  const named = [...String(out.message ?? '').matchAll(/\[([a-z0-9_.]+)\]/g)].pop()?.[1];
  throw { code: named ?? (out.reason === 'error' ? '' : out.reason), message: out.message ?? '' } satisfies Refusal;
}

export function WaitlistPage() {
  const invitedBy = new URLSearchParams(window.location.search).get('ref')?.trim() ?? '';
  const [email, setEmail] = useState('');
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const confirmation = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (joined) confirmation.current?.focus();
  }, [joined]);

  const join = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await enroll({ email: email.trim(), ...(invitedBy ? { referralCode: invitedBy } : {}) });
      setJoined(true);
    } catch (err) {
      setRefusal(err as Refusal);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="outreach-page invitation-theme dark" data-framework="react">
      <LivingBackdrop variant="ribbons" photoSrc={heroPhone} dim entrance={false} onReady={() => undefined} />
      <section role="main" className="outreach-workspace" aria-busy={busy} aria-labelledby="waitlist-heading">
        <div className="outreach-form-panel">
          <a className="brand-logo form-logo" href="/join" aria-label="INTAFACED">
            <img src={lockupBar} alt="INTAFACED" width={151} height={24} />
          </a>
          <div className="outreach-eyebrow-row">
            <p className="outreach-eyebrow">Waitlist</p>
          </div>
          {!joined ? (
            <form className="waitlist-join" noValidate onSubmit={join}>
              <h1 id="waitlist-heading">Join the waitlist</h1>
              <p className="outreach-small">You get a place in the queue. Places are released in waves.</p>
              {invitedBy && (
                <p className="outreach-small" data-testid="waitlist-invited-by">
                  Invited with code <strong>{invitedBy}</strong>
                </p>
              )}
              <HaloField>
                <HaloFieldLabel htmlFor="waitlist-email">Email address</HaloFieldLabel>
                <HaloFieldContent>
                  <HaloInput
                    id="waitlist-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(event: React.ChangeEvent<HTMLInputElement>) => setEmail(event.target.value)}
                  />
                </HaloFieldContent>
                <HaloFieldDescription>No account needed. We use it only for your place on the waitlist.</HaloFieldDescription>
              </HaloField>
              <PrimaryMetal type="submit" label="Join the waitlist" busyLabel="Joining…" busy={busy} disabled={busy || !email.trim()} />
            </form>
          ) : (
            <div className="waitlist-joined">
              <h1 id="waitlist-heading" ref={confirmation} tabIndex={-1}>
                You are on the waitlist
              </h1>
              <p className="outreach-small">Places are released in waves. There is nothing else you need to do.</p>
              {invitedBy && <p className="outreach-small">An invitation code counts the first time an address joins.</p>}
            </div>
          )}
          {refusal && (
            <p className="step-error" role="alert" data-code={refusal.code}>
              {refusalText(refusal)}
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
