/** After the result: the same desk with a real account on it. Only the public address, read once, and nobody has to sign in for it. */
import { useRef, useState } from 'react';
import { offeredOf } from '../../../base/first-look';
import { isPublicAddress, mayBecomeAddress, notWhole, ONLY_PUBLIC } from '../../../base/public-address';
import type { Live, Plug } from '../../../plug';
import type { Book, CopyNow, CopyPart } from '../../../plug/copy';
import { useFeed, useShell, val } from '../core';
import { bringAccount, type RecordedDesk } from './now';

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

interface Or {
  readonly asks: string;
  readonly says: string;
  take(): void;
}
interface Asks {
  /** It is read, and its desk is being drawn. */
  readonly opens: boolean;
  /** Its ten minutes take longer than its trades, so both are looked for at once. */
  readonly ahead: RecordedDesk['ahead'];
}
export function Own({ copy, opens, ahead }: Asks & { copy: CopyPart }) {
  const now = val(useFeed(copy.now)),
    book = offeredOf(val(useFeed(copy.books ?? NONE)));
  return (
    <Ask
      title="Now this desk with your own trades"
      opens={opens}
      reads={now?.at === 'reading'}
      says={said(now)}
      failed={now?.at === 'failed'}
      read={(address) => {
        bringAccount(true);
        void copy.read({ address });
        ahead({ address });
      }}
      or={
        book && {
          asks: 'No address at hand?',
          says: 'Look at a public account',
          take: () => {
            bringAccount(true);
            void copy.read({ book: book.id });
          },
        }
      }
    />
  );
}
/** The same from the desk of an account that the app lent: that one ends, and theirs comes. */
export function OwnNext({
  live,
  opens,
  ahead,
  today,
  look,
}: Asks & {
  live: Plug;
  /** What stands open on it right now. */ today?: Or | null;
  /** Quieter where something else on the panel comes first. */ look?: 'primary' | 'minor' | undefined;
}) {
  const [reads, wait] = useState(false),
    [fault, tell] = useState(''),
    { go } = useShell();
  return (
    <Ask
      title="Now with your own trades"
      look={look}
      opens={opens}
      reads={reads}
      says={reads ? 'Reading the account…' : fault}
      failed={!!fault}
      or={today ?? { asks: 'No address at hand?', says: 'Create an account', take: () => go('door', undefined, 'new') }}
      read={(address) => {
        bringAccount(true);
        wait(true);
        tell('');
        ahead({ address });
        void (live.look?.(address) ?? Promise.reject())
          .then((it) => 'refused' in it && tell(it.words))
          .catch(() => tell('That account can’t be read right now.'))
          .finally(() => wait(false));
      }}
    />
  );
}

/** Whoever has an account of their own finds these trades on it: they are carried over with the sign-up. */
export function TakeAlong({ look = 'primary' }: { look?: 'primary' | 'minor' }) {
  const { go } = useShell();
  return (
    <div className="ownTrades">
      <h3>Take these trades along</h3>
      <p>With an account of your own they stand on your desk, and you decide what happens next.</p>
      <div className="ownField">
        <button type="button" className={look} onClick={() => go('door', undefined, 'new')}>
          Create an account
        </button>
        <button type="button" className="minor" onClick={() => go('door')}>
          Sign in
        </button>
      </div>
    </div>
  );
}

function Ask({
  title,
  opens,
  reads,
  says,
  failed,
  read,
  or,
  look = 'primary',
}: {
  title: string;
  opens: boolean;
  reads: boolean;
  says: string;
  failed: boolean;
  read: (address: string) => void;
  /** For whoever has none at hand. */
  or?: Or | undefined;
  look?: 'primary' | 'minor' | undefined;
}) {
  const field = useRef<HTMLInputElement>(null),
    [why, warn] = useState(''),
    busy = opens || reads,
    words = opens ? 'Opening the desk…' : why || says;
  const take = (text: string): void => {
    if (!field.current) return;
    const v = text.trim(),
      fits = isPublicAddress(v);
    field.current.value = fits ? v : '';
    warn(fits ? '' : ONLY_PUBLIC);
  };
  const send = (): void => {
    const v = field.current?.value.trim() ?? '';
    const short = notWhole(v);
    if (short) return warn(short);
    if (!isPublicAddress(v)) return take(v);
    if (busy) return;
    warn('');
    read(v);
  };
  return (
    <form
      className="ownTrades"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <h3>{title}</h3>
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
        <button type="submit" className={look} disabled={busy}>
          {opens ? 'Opening…' : busy ? 'Reading…' : 'Show my trades'}
        </button>
      </div>
      {or && (
        <button
          type="button"
          className="borrow"
          disabled={busy}
          onClick={() => {
            warn('');
            or.take();
          }}
        >
          <span>{or.asks}</span> <b>{or.says}</b>
        </button>
      )}
      <p role="status" className={why || failed ? 'warn' : undefined}>
        {words || 'Read from Hyperliquid, no sign-in. Forgotten after 15 minutes.'}
      </p>
    </form>
  );
}
