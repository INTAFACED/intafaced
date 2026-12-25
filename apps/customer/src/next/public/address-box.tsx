/** Where somebody gives an address: on the first page, and in the box over an open account. Only the field itself holds what was typed. */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Watch } from '../night/answer';
import { NAME } from '../ui/night';
import { Icon, Mark } from '../ui/night/art';
import { Sheet } from '../ui/night/dialog';
import { readPasted, type Pasted } from '../night/address';

/** Hears something wherever on the page it happens, as long as the part that asks is on the screen. */
export function useAnywhere<Kind extends keyof WindowEventMap>(kind: Kind, hear: (event: WindowEventMap[Kind]) => void): void {
  useLayoutEffect(() => {
    addEventListener(kind, hear);
    return () => removeEventListener(kind, hear);
  });
}
/** Another field takes its own paste, like the time in "Back at". */
export const inField = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest('input, textarea, select, [contenteditable]') !== null;
export const textOf = (e: ClipboardEvent): string => e.clipboardData?.getData('text/plain') ?? '';

interface FormProps {
  field: RefObject<HTMLInputElement | null>;
  /** The id of the words beside it that somebody should hear with it. */
  about: string | undefined;
  /** Why the text that led here was refused. */
  wrong?: string | null;
  focus: boolean;
  filled?: string;
  /** A pasted address only fills the field, and opens when the person says so. */
  confirm?: boolean;
  look(address: string): void;
  children: ReactNode;
}
function AddressForm({ field, about, wrong: message = null, focus, filled = '', confirm = false, look, children }: FormProps) {
  const [wrong, warn] = useState(message);
  // Later than the sheet around it, which gives the focus to its first button when it opens.
  useEffect(() => {
    if (focus || message) field.current?.focus();
  }, [field, focus, message]);
  const fill = (text: string) => {
    field.current!.value = text;
  };
  const refuse = ({ words, secret }: Exclude<Pasted, { address: string }>) => {
    if (secret) fill('');
    warn(words);
    field.current!.focus();
  };
  /** What comes in at once gets into the field only when it is an address. */
  const take = (text: string) => {
    const found = readPasted(text);
    if (!('address' in found)) return refuse(found);
    if (!confirm) return look(found.address);
    fill(found.address);
    warn(null);
  };
  useAnywhere('paste', (e) => {
    if (inField(e.target) && e.target !== field.current) return;
    e.preventDefault();
    take(textOf(e));
  });
  return (
    <>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          const found = readPasted(field.current!.value);
          if ('address' in found) look(found.address);
          else refuse(found);
        }}
      >
        <div className="field">
          <Icon of="wallet" />
          <input
            ref={field}
            type="text"
            inputMode="text"
            placeholder="Public address   0x…"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            aria-label="Public Hyperliquid account address"
            aria-invalid={!!wrong}
            aria-describedby={[wrong && 'error', about].filter(Boolean).join(' ') || undefined}
            defaultValue={filled}
            onDrop={(e) => {
              e.preventDefault();
              take(e.dataTransfer.getData('text/plain'));
            }}
            onChange={(e) => {
              const found = readPasted(e.target.value);
              if ('secret' in found && found.secret) refuse(found);
              else warn(null);
            }}
          />
          <button
            type="button"
            className="erase"
            aria-label="Clear address"
            onClick={() => {
              fill('');
              warn(null);
              field.current!.focus();
            }}
          >
            <Icon of="close" />
          </button>
        </div>
        {children}
      </form>
      {wrong && (
        <p role="alert" id="error">
          {wrong}
        </p>
      )}
    </>
  );
}

interface Props {
  wrong: string | null;
  focus: boolean;
  look(address: string): void;
}
export function AddressBox(props: Props) {
  const field = useRef<HTMLInputElement>(null);
  const [sheet, open] = useState<'find' | 'privacy' | null>(null);
  return (
    <header>
      <div className="brand">
        <Mark />
        <div>
          <h1>{NAME}</h1>
          <p className="intro">Check your open positions on Hyperliquid.</p>
        </div>
      </div>
      <div id="start">
        <section id="entry" aria-label="Check a Hyperliquid account">
          <AddressForm field={field} about="privacy" {...props}>
            <button type="submit" className="primary">
              Check stops <Icon of="enter" />
            </button>
          </AddressForm>
          <button type="button" aria-haspopup="dialog" id="privacy" className="privacy" onClick={() => open('privacy')}>
            <Icon of="lock" />
            <span>Only Hyperliquid gets it. No key, no signature.</span>
          </button>
        </section>
      </div>
      <div className="tools">
        <button type="button" aria-haspopup="dialog" onClick={() => open('find')}>
          Find my address
        </button>
      </div>
      {sheet !== null && (
        <Sheet title={sheet === 'find' ? 'Find my address' : 'Where your address goes'} close={() => open(null)}>
          {sheet === 'find' ? (
            <>
              <h3>On this phone</h3>
              <p>Switch to the wallet you use with Hyperliquid. Choose the account you trade with, then tap its address to copy it.</p>
              <p>Return here, press and hold the field and choose Paste. The address starts with 0x and has 40 more characters.</p>
              <h3>On a computer</h3>
              <p>Copy the public address for the account from Hyperliquid or your wallet. Make sure it’s the account where you trade.</p>
              <p className="notice">Never paste a private key or seed phrase. You won’t connect a wallet or sign anything.</p>
            </>
          ) : (
            <Where />
          )}
          <button
            type="button"
            className="primary full"
            onClick={() => {
              open(null);
              requestAnimationFrame(() => field.current?.focus());
            }}
          >
            Back to the field
          </button>
        </Sheet>
      )}
    </header>
  );
}

const Where = () => (
  <>
    <p>
      Your browser sends the public address straight to Hyperliquid to read the account. Our servers never get it, and this page can’t
      trade.
    </p>
    <p>
      The page remembers the address only while it is open. It doesn’t write it into the page link, your browser’s history or its storage,
      so after a reload you paste it again.
    </p>
    <p className="notice">
      A link to an account has the address after the #. Your browser leaves that part out when it asks us for the page. Anyone who has the
      link can see the address, and a browser that opens it may keep it in its history.
    </p>
  </>
);

/** The page's own headers may forbid it to copy. Then the link stands here, selected, and the person copies it. */
function LinkTo({ address }: { address: string }) {
  const [copied, say] = useState(false);
  const [link, show] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, [link]);
  const copy = async () => {
    const made = `${location.origin}${location.pathname}#${address}`;
    try {
      await navigator.clipboard.writeText(made);
      say(true);
    } catch {
      show(made);
    }
  };
  if (link !== null)
    return (
      <>
        <p role="status">Your browser doesn’t let this page copy. The link is selected, so copy it from here.</p>
        <div className="field">
          <input ref={field} readOnly value={link} aria-label="Link to this account" />
        </div>
      </>
    );
  return (
    <button type="button" className="secondary full" onClick={() => void copy()}>
      {copied ? 'Link copied' : 'Copy a link to this account'}
    </button>
  );
}

interface ChangeProps {
  /** The account that is open. It stays open, with its watch, until the person confirms another one. */
  address: string;
  filled: string;
  watch: Watch;
  look(address: string): void;
  close(): void;
}
export function ChangeAddress({ address, filled, watch, look, close }: ChangeProps) {
  const field = useRef<HTMLInputElement>(null);
  // An alarm that comes in goes before the box. Whoever opens the box while one rings still gets it.
  const alarm = watch.open.length > 0;
  const [rang] = useState(alarm);
  const late = alarm && !rang;
  useEffect(() => {
    if (late) close();
  }, [late, close]);
  if (late) return null;
  return (
    <Sheet title="Change address" close={close}>
      <AddressForm field={field} about={watch.on ? 'ends' : undefined} focus confirm filled={filled} look={look}>
        {watch.on && (
          <p id="ends" className="notice">
            I’m watching the account that is open now. That watch ends when you open another one.
          </p>
        )}
        <button type="submit" className="primary full">
          {watch.on ? 'End the watch and check stops' : 'Check stops'} <Icon of="enter" />
        </button>
      </AddressForm>
      <h3>Where your address goes</h3>
      <Where />
      <LinkTo address={address} />
    </Sheet>
  );
}
