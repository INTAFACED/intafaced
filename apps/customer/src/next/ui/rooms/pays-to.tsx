/** Whose wallet a link pays, for the one who gives it out and for the one who pays it. */
import { useSyncExternalStore, type JSX } from 'react';
import { asksSix, lastSix } from '../../get-paid/whose.ts';
import type { GetPaidPart, Offer } from '../../plug/rooms/get-paid.ts';
import { useSpeech } from '../../speech/speech.ts';

/** What the seller reads to somebody who pays a large sum. It is the wallet that is open here, and only where the link pays that one. */
export function PaysTo({ of, wallet }: { of: Offer; wallet: GetPaidPart['wallet'] }): JSX.Element | null {
  const open = useSyncExternalStore(wallet.watch, wallet.read, wallet.read),
    { say } = useSpeech();
  if (of.wallet === undefined || open === null) return null;
  if (open.toLowerCase() !== of.wallet.toLowerCase())
    return (
      <p className="rk-note">{say('This pays your wallet that ends in {six}. Another one is open here.', { six: lastSix(of.wallet) })}</p>
    );
  return asksSix({ ...of, sends: 'buyer' }) ? (
    <p className="rk-note">
      {say('A large sum: your buyer has to type the last 6 characters of your address. Read them out, in person or by phone:')}{' '}
      <b>{lastSix(open)}</b>
    </p>
  ) : null;
}
/** The same step for the one who pays. Whoever asks for it also refuses without it (`asksSix`). */
export function Six({ value, type, className }: { value: string; type(words: string): void; className?: string }): JSX.Element {
  const { say } = useSpeech();
  return (
    <>
      <label className={className}>
        <span>{say('Last 6 characters')}</span>
        <input
          value={value}
          maxLength={12}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <p className="note rk-note">
        {say('This is a large sum. Ask the seller to read you the last 6 characters of their address, in person or by phone.')}
      </p>
    </>
  );
}
