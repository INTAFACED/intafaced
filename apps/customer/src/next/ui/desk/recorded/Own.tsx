/** After the result: the same desk with their own account on it. Only the public address, read once, and nobody has to sign in for it. */
import { useRef, useState } from 'react';
import { offeredOf } from '../../../base/first-look';
import { isPublicAddress, mayBecomeAddress, ONLY_PUBLIC } from '../../../base/public-address';
import type { Live } from '../../../plug';
import type { Book, CopyNow, CopyPart } from '../../../plug/copy';
import { useFeed, val } from '../core';
import { bringAccount } from './now';

const NONE: Live<readonly Book[]> = { read: () => NOT_HERE, watch: () => () => {} },
  NOT_HERE = { is: 'unknown', why: '' } as const;
const said = (now: CopyNow | undefined): string =>
  now?.at === 'failed'
    ? now.words
    : now?.at !== 'reading'
      ? ''
      : now.ahead
        ? `${now.ahead} ahead of you`
        : now.again
          ? 'Hyperliquid is slow to answer. Still reading…'
          : 'Reading the account…';

export function Own({ copy, opens }: { copy: CopyPart; /** It is read, and its desk is being drawn. */ opens: boolean }) {
  const now = val(useFeed(copy.now)),
    book = offeredOf(val(useFeed(copy.books ?? NONE))),
    field = useRef<HTMLInputElement>(null),
    [why, warn] = useState(''),
    busy = opens || now?.at === 'reading',
    words = opens ? 'Opening the desk…' : why || said(now);
  const take = (text: string): void => {
    if (!field.current) return;
    const v = text.trim(),
      fits = isPublicAddress(v);
    field.current.value = fits ? v : '';
    warn(fits ? '' : ONLY_PUBLIC);
  };
  const read = (): void => {
    const v = field.current?.value.trim() ?? '';
    if (!isPublicAddress(v)) return take(v);
    if (busy) return;
    warn('');
    bringAccount(true);
    void copy.read({ address: v });
  };
  return (
    <form
      className="ownTrades"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        read();
      }}
    >
      <h3>Now this desk with your own trades</h3>
      <div className="ownField">
        <input
          ref={field}
          aria-label="Public Hyperliquid address"
          placeholder="Public address, 0x…"
          disabled={busy}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          onPaste={(e) => {
            e.preventDefault();
            take(e.clipboardData.getData('text/plain'));
          }}
          onDrop={(e) => {
            e.preventDefault();
            take(e.dataTransfer.getData('text/plain'));
          }}
          onChange={(e) => {
            if (mayBecomeAddress(e.target.value)) warn('');
            else take(e.target.value);
          }}
        />
        <button type="submit" className="primary" disabled={busy}>
          {opens ? 'Opening…' : busy ? 'Reading…' : 'Show my trades'}
        </button>
      </div>
      <p role="status" className={why || now?.at === 'failed' ? 'warn' : undefined}>
        {words || 'Read from Hyperliquid, no sign-in. Kept 15 minutes.'}
      </p>
      {book && !words ? (
        <button
          type="button"
          className="minor"
          onClick={() => {
            bringAccount(true);
            void copy.read({ book: book.id });
          }}
        >
          Or borrow a public account
        </button>
      ) : null}
    </form>
  );
}
