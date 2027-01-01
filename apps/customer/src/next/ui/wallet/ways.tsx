/** What opens their wallet when this device is gone: said in one line, added to before that, and the way back in after it. */
import { useState, type JSX } from 'react';
import type { PersonOrder, Wallets, WayBack } from '../../plug/person.ts';
import { dateWords, timeWords } from '../../base/locale.ts';
import { useNow } from '../../base/use-live.ts';

type Made = NonNullable<Wallets['made']>;
export type Press = (order: PersonOrder, mark: string) => void;

const at = (t: number): string =>
  `${dateWords(t, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeWords(t, { hour: '2-digit', minute: '2-digit' })}`;
/** "3 days", and never shorter than it is. */
export function spanOf(seconds: number): string {
  const [n, one] =
    seconds >= 2 * 86_400
      ? [Math.ceil(seconds / 86_400), 'day']
      : seconds >= 2 * 3_600
        ? [Math.ceil(seconds / 3_600), 'hour']
        : seconds >= 120
          ? [Math.ceil(seconds / 60), 'minute']
          : [seconds, 'second'];
  return `${n} ${one}${n === 1 ? '' : 's'}`;
}

const SURVIVES: Readonly<Record<Made['outlives'], string>> = {
  'sign-in': 'Your sign-in opens it on any other device.',
  'second passkey': 'Another passkey of yours opens it.',
  'copied passkey': 'The copy of your passkey in your Apple, Google or password manager account opens it.',
  mail: 'A code by email lets you back in after a wait.',
  key: 'The key you wrote down opens it in another wallet.',
  nothing: 'Nobody can open it again, not even us. Add a second way in.',
  unknown: 'Only your passkey opens it. Unless a copy of that is kept elsewhere, your wallet is gone for good. We can’t open it either.',
};
export const isBare = ({ outlives }: Made): boolean => outlives === 'nothing' || outlives === 'unknown';
export const Survives = ({ of }: { of: Made }): JSX.Element => (
  <p className={`wl-small${isBare(of) ? ' wl-heed' : ''}`}>
    <b>If you lose this device:</b> {SURVIVES[of.outlives]}
  </p>
);

/** Somebody who is signed in as them asked for a new passkey. Whether that was them, only they know, so both are one press away. */
export function Back({ of, busy, waits, press }: { of: WayBack; busy: boolean; waits: string | null; press: Press }): JSX.Element {
  const [code, type] = useState(''),
    now = useNow(1_000);
  const step = of.step === 'waits' && now >= of.due ? 'due' : of.step,
    go = (what: PersonOrder, mark: string) => () => (busy ? undefined : press(what, mark)),
    send = go({ do: 'get back into the wallet', step: 'send the code' }, 'send');
  return (
    <section className="wl-back" aria-label="A new passkey for your wallet">
      <b>{step === 'earlier' ? 'Your earlier passkey may still open your wallet' : 'Someone asked for a new passkey to your wallet'}</b>
      {step === 'earlier' ? null : (
        <p>
          Asked {at(of.asked)}.{' '}
          {step === 'waits'
            ? `From ${at(of.due)} an email code can open your wallet. Until then it can’t.`
            : 'The wait is over: a code to your email opens your wallet.'}{' '}
          If this wasn’t you, stop it and change your password.
        </p>
      )}
      {step === 'code' ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go({ do: 'get back into the wallet', step: 'use the code', code }, 'code')();
          }}
        >
          <label>
            <span>Code from the email{of.sentTo ? ` to ${of.sentTo}` : ''}</span>
            <input
              value={code}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={12}
              onChange={(e) => type(e.target.value)}
            />
          </label>
          <button type="submit" className="press wl-main" aria-busy={waits === 'code'} aria-disabled={busy || undefined}>
            {waits === 'code' ? 'Confirm in your browser…' : 'Make a new passkey'}
          </button>
          <button type="button" className="press quiet wl-main" aria-disabled={busy || undefined} onClick={send}>
            Email a new code
          </button>
        </form>
      ) : step === 'due' ? (
        <button type="button" className="press wl-main" aria-busy={waits === 'send'} aria-disabled={busy || undefined} onClick={send}>
          {waits === 'send' ? 'Sending…' : 'Email me the code'}
        </button>
      ) : step === 'passkey' || step === 'earlier' ? (
        <button
          type="button"
          className="press wl-main"
          aria-busy={waits === 'passkey now'}
          aria-disabled={busy || undefined}
          onClick={go({ do: 'get back into the wallet', step: 'make the passkey' }, 'passkey now')}
        >
          {step === 'earlier'
            ? waits === 'passkey now'
              ? 'Asking…'
              : 'Take the earlier one away'
            : waits === 'passkey now'
              ? 'Confirm in your browser…'
              : 'Make the passkey'}
        </button>
      ) : null}
      {/* It never waits for another press. */}
      {step === 'earlier' ? null : (
        <button
          type="button"
          className="press quiet wl-main"
          aria-busy={waits === 'stop'}
          onClick={() => press({ do: 'get back into the wallet', step: 'stop' }, 'stop')}
        >
          Stop it
        </button>
      )}
    </section>
  );
}
