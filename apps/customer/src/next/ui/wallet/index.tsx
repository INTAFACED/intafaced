/**
 * The wallets somebody can trade from, on one card over whatever page they are on: the one we make with them, a second way back to it, and the ones their
 * own browser has. The desk, Home and the phone open the same card, so that "which wallet is mine" has one place.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import type { Answer, PersonHere, PersonOrder, Secret, Wallets } from '../../plug/person.ts';
import { day, Sign, useKnown } from '../columns/kit.tsx';
import { Over } from '../over/index.tsx';
import './wallet.css';

type Mine = PersonHere & Required<Pick<PersonHere, 'wallets' | 'picking'>>;
const has = (p: PersonHere | undefined): p is Mine => !!p?.wallets && !!p.picking;

/** Nothing until it is asked for. */
export default function WalletCard({ plug }: { plug: Plug }): JSX.Element | null {
  return has(plug.person) ? <Card person={plug.person} /> : null;
}

const MARK = {
  wallet: 'M2.800 5.500h12.400v9H2.800zM2.800 5.500 12 2.800v2.700M11.900 10h.2',
  finger:
    'M3.700 11V9a5.300 5.300 0 0 1 9-3.800M14.300 8c.1 1.900 0 3.700-.4 5.400M6.300 13.800V9.200a2.700 2.700 0 0 1 5.400 0c0 2.100-.2 3.900-.9 5.600M9 9.200c0 2.400-.2 4.200-.8 6',
  key: 'M6 6.200a2.800 2.800 0 1 0 0 5.600 2.800 2.800 0 0 0 0-5.600zM8.800 9h6.700M12.700 9v2.500M15 9v1.900',
} as const;
const Mark = ({ of }: { of: keyof typeof MARK }): JSX.Element => (
  <svg viewBox="0 0 18 18" aria-hidden>
    <path d={MARK[of]} />
  </svg>
);
/** Said before the last few, so that nobody finds out in the middle of something. */
const FEW = 5;
function Left({ of }: { of: NonNullable<Wallets['made']>['left'] }): JSX.Element | null {
  if (!of || of.more > FEW) return null;
  const { more, ends, again } = of,
    then = `All of it is back on ${day(again)}.`;
  const still = `ends orders and takes permissions away, ${ends === 1 ? 'once' : `${ends} times`}`;
  return (
    <p className="wl-small wl-heed" role="status">
      {more > 0
        ? `It can confirm ${more === 1 ? 'one more thing' : `${more} more things`} this month. After that it only ${still}. ${then}`
        : ends > 0
          ? `It has confirmed all it can this month. It still ${still}. ${then}`
          : `It can confirm nothing more this month. What you set still ends by itself on its end date, and your main key still stops protected money. ${then}`}
    </p>
  );
}
const Line = ({
  face,
  name,
  more,
  end,
  press,
  off,
}: {
  face: ReactNode;
  name: string;
  more?: string;
  end: string;
  press?: () => void;
  off?: boolean;
}): JSX.Element => {
  const inside = (
    <>
      <i className="wl-face">{face}</i>
      <span className="name">
        {name} {more ? <small>{more}</small> : null}
      </span>
      <span className="end">{end}</span>
    </>
  );
  return (
    <li>
      {press ? (
        <button type="button" aria-disabled={off || undefined} onClick={() => (off ? undefined : press())}>
          {inside}
        </button>
      ) : (
        <div>{inside}</div>
      )}
    </li>
  );
};

/** What is going on: the press that waits, what came of the last one, and a key that is shown once. */
interface Now {
  waits: string | null;
  said: { words: string; good: boolean } | null;
  key: Secret | null;
}
const QUIET: Now = { waits: null, said: null, key: null };

function Card({ person }: { person: Mine }): JSX.Element {
  const box = useRef<HTMLDialogElement>(null),
    title = useId(),
    known = useLive(person.wallets),
    it = useKnown(person.wallets),
    [now, set] = useState<Now>(QUIET),
    here = useRef(true),
    shown = useRef<Secret | null>(null);
  shown.current = now.key;
  const shut = (): void => person.picking.set(false);
  useLayoutEffect(() => {
    const dialog = box.current!;
    here.current = true;
    dialog.showModal();
    return () => {
      here.current = false;
      dialog.close();
    };
  }, []);
  // The key goes with the card.
  useEffect(() => () => shown.current?.forget(), []);
  /** `mark`: which press it was. */
  const give = async (order: PersonOrder, mark: string): Promise<Answer> => {
    set({ ...QUIET, waits: mark });
    const answer = await person.do(order);
    if (!here.current) {
      if (answer.result === 'done') for (const one of answer.once ?? []) one.forget();
      return answer;
    }
    set({
      waits: null,
      said: answer.result === 'asks' ? null : { words: answer.words, good: answer.result === 'done' },
      key: (answer.result === 'done' && answer.once?.[0]) || null,
    });
    return answer;
  };
  return (
    <dialog
      ref={box}
      className="glass over comes wl surfaceControls"
      aria-labelledby={title}
      onCancel={(e) => {
        e.preventDefault();
        // A key that is shown once is put away only by the press that says so.
        if (!now.key) shut();
      }}
      // A browser ignores cancel on repeated Escape and closes the dialog natively; keep the one-time key open or sync picking state.
      onClose={() => {
        if (!here.current || !box.current || box.current.open) return;
        if (now.key && box.current.isConnected) box.current.showModal();
        else shut();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        if ((e.target as Element).matches('.ov-veil') && !now.key) shut();
      }}
    >
      <div className="ov-veil" />
      <Over>
        {now.key ? null : (
          <button type="button" className="x ov-x" aria-label="Close" onClick={shut}>
            <Sign of="shut" />
          </button>
        )}
        <div className="wl-in">
          <h1 id={title}>
            {now.key ? 'Its key' : it && !it.made && !it.used && !('no' in it.make) ? 'A wallet of your own' : 'Your wallet'}
          </h1>
          {now.key ? (
            <Key of={now.key} words={now.said?.words ?? ''} kept={() => (now.key?.forget(), set(QUIET))} />
          ) : it ? (
            <Said it={it} now={now} give={give} shut={shut} />
          ) : (
            <p role="status">{known.is === 'unknown' ? known.why : 'Still looking for your wallet…'}</p>
          )}
        </div>
      </Over>
    </dialog>
  );
}

type Give = (order: PersonOrder, mark: string) => Promise<Answer>;
const PHONE = 'open this page in the browser inside that wallet’s own app';

function Said({ it, now, give, shut }: { it: Wallets; now: Now; give: Give; shut(): void }): JSX.Element {
  const { made, make, here, used } = it,
    busy = now.waits !== null,
    inUse = here.find((one) => one.used),
    canMake = !made && !('no' in make),
    phone = document.documentElement.hasAttribute('data-phone');
  const pick = (id: string): void => {
    // They came to say which one: once it is said, they go on where they were.
    void give({ do: 'connect a wallet', id }, id).then((answer) => {
      if (answer.result === 'done') shut();
    });
  };
  const top = inUse ?? (made ? here.find((one) => one.ours) : undefined),
    others = here.filter((one) => one !== top),
    address = inUse ? used : (made?.address ?? null);
  return (
    <>
      {address ? (
        <Address
          of={address}
          name={top?.name ?? 'INTAFACED wallet'}
          open={!!inUse}
          asked={busy}
          {...(!inUse && top ? { press: () => pick(top.id) } : {})}
        />
      ) : (
        <p>
          {!canMake
            ? 'No wallet is open. Choose the one you trade with.'
            : make.opens === 'passkey'
              ? 'Your money lies in a wallet that only you can open. We can’t, and there are no secret words to lose.'
              : 'What you trade with lies in a wallet of your own.'}
        </p>
      )}
      {address && (inUse?.ours ?? true) && made ? (
        <Ours
          made={made}
          second={it.second ? (it.here.find((one) => one.ours)?.id ?? '') : null}
          busy={busy}
          waits={now.waits}
          give={give}
          shut={shut}
        />
      ) : null}
      {canMake ? (
        <>
          <button
            type="button"
            className="press wl-main"
            data-first=""
            aria-busy={now.waits === 'make'}
            aria-disabled={busy || undefined}
            onClick={() => (busy ? undefined : void give({ do: 'make a wallet' }, 'make'))}
          >
            {now.waits === 'make' ? (make.opens === 'passkey' ? 'Follow your browser…' : 'Making it…') : 'Make my wallet'}
          </button>
          <p className="wl-small">
            {make.opens === 'passkey'
              ? 'Your fingerprint, your face or this device’s code opens it.'
              : 'It opens by itself wherever you sign in.'}
          </p>
        </>
      ) : null}
      {now.said ? (
        <p className={now.said.good ? 'wl-good' : 'wl-no'} role={now.said.good ? 'status' : 'alert'}>
          {now.said.words}
        </p>
      ) : null}
      <h2>{inUse || made ? 'Trade from another one' : canMake ? 'Or use the one you have' : 'In this browser'}</h2>
      {others.length > 0 ? (
        <ul>
          {others.map((one) => (
            <Line
              key={one.id}
              face={one.picture ? <img src={one.picture} alt="" /> : <Mark of="wallet" />}
              name={one.name}
              {...(one.ours ? { more: 'the one we made with you' } : {})}
              end={now.waits === one.id ? 'Say yes there…' : 'Use it'}
              press={() => pick(one.id)}
              off={busy && (now.waits === one.id || now.waits === 'make')}
            />
          ))}
        </ul>
      ) : (
        <p className="wl-small">
          {inUse && !inUse.ours ? 'No other wallet is here. ' : ''}To trade with one you have, such as MetaMask,{' '}
          {phone ? PHONE : 'open this page in the browser where it is installed'}.
        </p>
      )}
      {address && others.length > 0 ? <p className="wl-small wl-foot">Every room then shows what lies in that one.</p> : null}
    </>
  );
}

/** The whole address: two of them can begin and end alike. */
function Address({
  of,
  name,
  open,
  asked,
  press,
}: {
  of: string;
  name: string;
  open: boolean;
  /** Another one is being asked right now, so nobody says anything about this one. */ asked: boolean;
  press?: () => void;
}): JSX.Element {
  const [said, say] = useState('Copy');
  return (
    <div className="wl-one">
      <span>
        <b>{name}</b>
        <small>{open ? 'you trade from it' : asked ? '' : 'not open in this tab'}</small>
        {press && !asked ? (
          <button type="button" className="press" onClick={press}>
            Open it
          </button>
        ) : null}
        <button
          type="button"
          className="press quiet"
          onClick={() =>
            void navigator.clipboard.writeText(of).then(
              () => say('Copied'),
              () => say('Copy it by hand'),
            )
          }
        >
          {said}
        </button>
      </span>
      <code>{of}</code>
    </div>
  );
}

function Ours({
  made,
  second,
  busy,
  waits,
  give,
  shut,
}: {
  made: NonNullable<Wallets['made']>;
  /** This one, where a second one without a passkey can be made beside it. */
  second: string | null;
  busy: boolean;
  waits: string | null;
  give: Give;
  shut(): void;
}): JSX.Element {
  const { opens, keptBy, backup, backedUp, since } = made;
  const then = (order: Parameters<Give>[0], waiting: string): void =>
    void give(order, waiting).then((answer) => {
      if (answer.result === 'done') shut();
    });
  if (opens === 'sign-in')
    return (
      <p className="wl-small">It opens by itself wherever you sign in, so there is nothing to keep safe. What it holds isn’t real money.</p>
    );
  return (
    <>
      {second !== null ? (
        <>
          <p className="wl-small">
            You made it on {day(since)}, and only the passkey from then opens it. If that passkey isn’t on this device, trade from a new
            wallet that needs none.
          </p>
          <button
            type="button"
            className="press wl-main"
            data-first=""
            aria-busy={waits === 'second'}
            aria-disabled={busy || undefined}
            onClick={() => (busy ? undefined : then({ do: 'make a wallet', second: true }, 'second'))}
          >
            {waits === 'second' ? 'Making it…' : 'Make one without a passkey'}
          </button>
          <button
            type="button"
            className="press quiet wl-main"
            aria-disabled={busy || undefined}
            onClick={() => (busy ? undefined : then({ do: 'connect a wallet', id: second }, 'first'))}
          >
            I have its passkey here
          </button>
          <p className="wl-small">It opens by itself wherever you sign in. The one above stays yours, and stays on this card.</p>
        </>
      ) : (
        <p className="wl-small">
          Your passkey opens it, and nothing else does{keptBy ? `. ${keptBy} keeps it locked, and we never have its key` : ''}. On a new
          device, take the passkey saved with your Apple or Google account, or point your phone at the code your browser shows.
        </p>
      )}
      <Left of={made.left} />
      {backup.length > 0 ? (
        <>
          <h2>{backedUp ? `A second way in, since ${day(backedUp)}` : 'Keep a second way in'}</h2>
          <ul>
            {backup.includes('second passkey') ? (
              <Line
                face={<Mark of="finger" />}
                name="Add a passkey"
                more="this device, or a security key"
                end={waits === 'passkey' ? 'Follow your browser…' : 'Add'}
                press={() => void give({ do: 'back up the wallet', with: 'second passkey' }, 'passkey')}
                off={busy}
              />
            ) : null}
            {backup.includes('key') ? (
              <Line
                face={<Mark of="key" />}
                name="Write down its key"
                more="shown once"
                end={waits === 'key' ? 'Follow your browser…' : 'Show it'}
                press={() => void give({ do: 'back up the wallet', with: 'key' }, 'key')}
                off={busy}
              />
            ) : null}
          </ul>
        </>
      ) : second !== null ? null : (
        <p className="wl-small wl-heed">
          There is no second way in yet. Keep this passkey: without it nobody can open your wallet, not even us.
        </p>
      )}
    </>
  );
}

function Key({ of, words, kept }: { of: Secret; words: string; kept(): void }): JSX.Element {
  const [said, say] = useState('Copy it');
  return (
    <>
      <p>{words} Whoever has it has your money. Write it down where only you look. It is shown now and never again.</p>
      <code className="wl-key">{of.show()?.join('\n')}</code>
      <span className="wl-two">
        <button type="button" className="press wl-main" onClick={kept}>
          I wrote it down
        </button>
        <button
          type="button"
          className="press quiet wl-main"
          onClick={() => void of.copy().then((ok) => say(ok ? 'Copied' : 'Copy it by hand'))}
        >
          {said}
        </button>
      </span>
    </>
  );
}
