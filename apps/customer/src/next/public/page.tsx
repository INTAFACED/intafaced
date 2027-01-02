/** The address stays in the memory of this page. A link may bring one after the #, and the page takes it out at once. */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { openNight, type Night } from '../night';
import { NAME, NightRoom } from '../ui/night';
import { Icon } from '../ui/night/art';
import { mask } from '../ui/night/say';
import { useShown } from '../ui/night/use-night';
import { readPasted } from '../night/address';
import { AddressBox, ChangeAddress, inField, textOf, useAnywhere } from './address-box';
import type { Exchange } from './exchange';
import { FUNDS } from './funds';
import { follow } from './live';
import { keys } from '../base/keys';

interface Route {
  address: string | null;
  wrong: string | null;
  focus: boolean;
}
function fromLink(): Route {
  const raw = location.hash.slice(1);
  if (!raw) return { address: null, wrong: null, focus: false };
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    /* A broken link still gets a useful message. */
  }
  const pasted = readPasted(decoded);
  return 'address' in pasted ? { address: pasted.address, wrong: null, focus: false } : { address: null, wrong: pasted.words, focus: true };
}
/** Whatever came after the # is read by now. It leaves the address bar, and no entry in the history keeps it. */
function cleanLink() {
  if (location.hash) history.replaceState(history.state, '', location.pathname + location.search);
}

export function Page({ exchange }: { exchange: Exchange }) {
  const [page, set] = useState(fromLink);
  const [entry, reset] = useState(0);
  /** What stands in the box over an open account. Null: the box is closed. */
  const [asked, ask] = useState<string | null>(null);
  const go = useCallback((route: Route) => {
    set(route);
    reset((i) => i + 1);
    ask(null);
  }, []);
  const start = useCallback((wrong: string | null) => go({ address: null, wrong, focus: true }), [go]);
  const look = useCallback(
    (address: string) => {
      // Back leads from an account to the first page. That needs an entry of its own, and it doesn't name the account.
      if (history.state === null) history.pushState('account', '');
      go({ address, wrong: null, focus: false });
    },
    [go],
  );
  const change = useCallback(() => ask((now) => now ?? ''), []);
  const close = useCallback(() => ask(null), []);
  useAnywhere('hashchange', () => {
    const link = fromLink();
    cleanLink();
    if (page.address === null) go(link);
    else if (link.address !== null && link.address !== page.address) ask(link.address);
  });
  useAnywhere('keydown', (e) => {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return;
    e.preventDefault();
    if (page.address === null) start(null);
    else change();
  });
  useAnywhere('paste', (e) => {
    // The first page and the open box listen for themselves.
    if (page.address === null || asked !== null || inField(e.target)) return;
    const pasted = readPasted(textOf(e));
    if (!('address' in pasted) || pasted.address === page.address) return;
    e.preventDefault();
    ask(pasted.address);
  });
  useLayoutEffect(() => {
    cleanLink();
    window.scrollTo(0, 0);
  }, [page]);
  return (
    <div id="room" className={page.address === null ? 'night entry' : 'night'}>
      {page.address === null ? (
        <>
          <AddressBox key={entry} wrong={page.wrong} focus={page.focus} look={look} />
          <Example exchange={exchange} look={look} />
        </>
      ) : (
        <Account key={page.address} {...{ exchange, address: page.address, asked, start, look, change, close }} />
      )}
      <Foot first={page.address === null} />
    </div>
  );
}

function useAccount(exchange: Exchange, address: string | null) {
  const [current, keep] = useState<{ address: string; night: Night } | null>(null);
  useEffect(() => {
    if (address === null) return;
    const source = follow(exchange, address, { days: true });
    const night = openNight(source, exchange.clock);
    keep({ address, night });
    return () => {
      night.close();
      source.close();
    };
  }, [exchange, address]);
  return current?.address === address ? current.night : null;
}

function Example({ exchange, look }: { exchange: Exchange; look(address: string): void }) {
  const [index, next] = useState(0);
  const [chosen, choose] = useState<number | null>(null);
  const fund = FUNDS[chosen ?? index];
  const night = useAccount(exchange, fund?.address ?? null);
  useEffect(() => {
    document.title = NAME;
  }, []);
  return (
    <>
      <Examples selected={fund?.name} choose={choose} />
      {!fund ? (
        <main>
          <p className="waiting" role="status">
            I couldn’t find an open position in the public funds. You can still check your address.
          </p>
        </main>
      ) : night === null ? (
        <p className="waiting" role="status">
          Reading a public fund…
        </p>
      ) : (
        <Sample key={fund.address} night={night} fund={fund} skip={chosen === null ? () => next(index + 1) : undefined} look={look} />
      )}
    </>
  );
}
export function Examples({ selected, choose }: { selected: string | undefined; choose(index: number): void }) {
  return (
    <nav className="funds" aria-label="Example funds">
      <span>Public funds</span>
      {FUNDS.map((fund, i) => (
        <button type="button" key={fund.name} aria-pressed={selected === fund.name} onClick={() => choose(i)}>
          {fund.name}
        </button>
      ))}
    </nav>
  );
}
interface SampleProps {
  night: Night;
  fund: (typeof FUNDS)[number];
  skip?(): void;
  look(address: string): void;
}
function Sample({ night, fund, skip, look }: SampleProps) {
  const checked = useShown(night, 'checked');
  const answer = useShown(night, 'answer');
  const ready = checked !== null && checked.positions > 0;
  useLayoutEffect(() => {
    if (ready) night.know();
  }, [ready, night]);
  useLayoutEffect(() => {
    if (answer !== null && !ready) skip?.();
  }, [answer, ready, skip]);
  return <NightRoom night={night} whose={<FundLabel name={fund.name} />} example={() => look(fund.address)} />;
}
export const FundLabel = ({ name }: { name: string }) => (
  <>
    <b>
      <Icon of="stack" />A public fund
    </b>
    <span>{name}</span>
  </>
);

interface AccountProps {
  address: string;
  asked: string | null;
  start(wrong: string | null): void;
  look(address: string): void;
  change(): void;
  close(): void;
}
function Account({ exchange, ...props }: AccountProps & { exchange: Exchange }) {
  const night = useAccount(exchange, props.address);
  return night === null ? null : <Reading night={night} {...props} />;
}
function Reading({ night, address, asked, start, look, change, close }: AccountProps & { night: Night }) {
  const answer = useShown(night, 'answer');
  const wrong = answer?.doubts.find((reason) => reason.what === 'no account');
  useLayoutEffect(() => {
    if (wrong) start([wrong.words, wrong.todo].filter(Boolean).join(' '));
  }, [wrong, start]);
  useAnywhere('popstate', () => {
    // A new part after the # comes this way too, and is read as a link.
    if (location.hash) return;
    start(null);
  });
  if (wrong) return null;
  return (
    <>
      <NightRoom night={night} change={change} whose={<Whose address={address} />} />
      {asked !== null && <ChangeAddress key={asked} filled={asked} look={look} close={close} />}
    </>
  );
}
export function Whose({ address }: { address: string }) {
  const fund = FUNDS.find((each) => each.address === address);
  return (
    <>
      <b>{fund?.name ?? mask(address)}</b>
      <span>{fund ? 'Public fund' : 'Hyperliquid'}</span>
    </>
  );
}
export const Foot = ({ first = true }: { first?: boolean }) => (
  <footer>
    <span>Read only · Hyperliquid</span>
    <span className="key-hint">
      <kbd>←</kbd>
      <kbd>→</kbd> Nights <kbd>Esc</kbd> Reset <kbd>{keys('mod K')}</kbd> Change address
    </span>
    {/* An open account has the way on beside its answer. */}
    {first && (
      <a href="/">
        Open INTAFACED <Icon of="out" size={13} />
      </a>
    )}
  </footer>
);
