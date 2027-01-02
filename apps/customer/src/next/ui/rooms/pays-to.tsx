/** Whose wallet a link pays, for the one who gives it out and for the one who pays it. */
import { useSyncExternalStore, type JSX } from 'react';
import { isLarge, lastSix } from '../../get-paid/whose.ts';
import type { GetPaidPart, Offer } from '../../plug/rooms/get-paid.ts';
import { useSpeech } from '../../speech/speech.ts';

/** What the seller reads to somebody who pays a large sum. It is the wallet that is open here, and only where the link pays that one. */
export function PaysTo({
  of,
  wallet,
}: {
  of: Pick<Offer, 'wallet' | 'amount' | 'kind'>;
  wallet: GetPaidPart['wallet'];
}): JSX.Element | null {
  const open = useSyncExternalStore(wallet.watch, wallet.read, wallet.read),
    { say } = useSpeech();
  if (of.wallet === undefined || open === null) return null;
  if (open.toLowerCase() !== of.wallet.toLowerCase())
    return (
      <p className="rk-note">{say('This pays your wallet that ends in {six}. Another one is open here.', { six: lastSix(of.wallet) })}</p>
    );
  return isLarge({ ...of, sends: 'buyer' }) ? (
    <p className="rk-note">
      {say('A large sum: your buyer has to type the last 6 characters of your address. Read them out, in person or by phone:')}{' '}
      <b>{lastSix(open)}</b>
    </p>
  ) : (
    <p className="rk-note">{say('Pays your wallet that ends in {six}.', { six: lastSix(open) })}</p>
  );
}
/** The same step for the one who pays. Whoever asks for it also refuses without it (`asksSix`). */
export function Six({
  value,
  type,
  className,
  large,
}: {
  value: string;
  type(words: string): void;
  className?: string;
  /** Otherwise it is asked because their link names no address. */
  large: boolean;
}): JSX.Element {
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
        {say(
          large
            ? 'This is a large sum. Ask the seller to read you the last 6 characters of their address, in person or by phone.'
            : 'This link has lost the seller’s address. Open the whole link, or ask the seller to read you its last 6 characters.',
        )}
      </p>
    </>
  );
}
