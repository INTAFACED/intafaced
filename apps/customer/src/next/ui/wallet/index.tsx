/**
 * The wallets somebody can trade from, on one card over whatever page they are on: the one we make with them, a second way back to it, and the ones their
 * own browser has. The desk, Home and the phone open the same card, so that "which wallet is mine" has one place.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { Feedback } from '../../base/feedback.tsx';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import type { Answer, PersonHere, PersonOrder, Secret, Wallets } from '../../plug/person.ts';
import { day, Sign, useKnown } from '../columns/kit.tsx';
import { Over } from '../over/index.tsx';
import { Back, spanOf, Survives } from './ways.tsx';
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
  mail: 'M2.800 4.800h12.400v8.600H2.800zM3.100 5.200 9 9.800l5.900-4.600',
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
          : `It can confirm nothing more this month. Permissions you set still expire on their end date, and your main key still stops protected money. ${then}`}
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

/** What is going on: the press that waits, what came of the last one, and a key while it is shown. */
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
    // The page behind it blurs on the phone (`phone.css`).
    const { dataset } = document.documentElement;
    dataset['card'] = '';
    return () => {
      here.current = false;
      delete dataset['card'];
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
        {/* Not beside a key: what they tell us brings a picture of the screen along. */}
        {now.key ? null : <Feedback />}
        <div className="wl-in">
          <h1 id={title}>
            {now.key ? 'Its key' : it && !it.made && !it.used && !('no' in it.make) ? 'Set up your wallet' : 'Your wallet'}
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
              ? 'Create a passkey to open your wallet. We can’t open it for you. No recovery words to save.'
              : 'Create a wallet for trading.'}
        </p>
      )}
      {/* Whichever wallet they trade from: somebody may be on the way into the other one. */}
      {made?.back ? <Back of={made.back} busy={busy} waits={now.waits} press={(order, mark) => void give(order, mark)} /> : null}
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
            {now.waits === 'make' ? (make.opens === 'passkey' ? 'Confirm in your browser…' : 'Creating wallet…') : 'Create wallet'}
          </button>
          <p className="wl-small">
            {make.opens === 'passkey' ? 'Confirm with your fingerprint, face or device PIN.' : 'This wallet opens when you sign in.'}
          </p>
        </>
      ) : null}
      {now.said ? (
        <p className={now.said.good ? 'wl-good' : 'wl-no'} role={now.said.good ? 'status' : 'alert'}>
          {now.said.words}
        </p>
      ) : null}
      <h2>{inUse || made ? 'Switch wallets' : canMake ? 'Connect an existing wallet' : 'In this browser'}</h2>
      {others.length > 0 ? (
        <ul>
          {others.map((one) => (
            <Line
              key={one.id}
              face={one.picture ? <img src={one.picture} alt="" /> : <Mark of="wallet" />}
              name={one.name}
              {...(one.ours ? { more: 'INTAFACED wallet' } : {})}
              end={now.waits === one.id ? 'Confirm in wallet…' : 'Connect'}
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
      {address && others.length > 0 ? (
        <p className="wl-small wl-foot">Switching wallets changes the balances and positions you see.</p>
      ) : null}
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
        <small>{open ? 'Trading wallet' : asked ? '' : 'Disconnected in this tab'}</small>
        {press && !asked ? (
          <button type="button" className="press" onClick={press}>
            Open wallet
          </button>
        ) : null}
        <button
          type="button"
          className="press quiet"
          onClick={() =>
            void navigator.clipboard.writeText(of).then(
              () => say('Copied'),
              () => say('Select and copy the address'),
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
  const { opens, keptBy, backup, backedUp, since, mail, back } = made;
  const press = (order: PersonOrder, mark: string): void => void give(order, mark);
  const then = (order: Parameters<Give>[0], waiting: string): void =>
    void give(order, waiting).then((answer) => {
      if (answer.result === 'done') shut();
    });
  if (opens === 'sign-in')
    return (
      <>
        <p className="wl-small">This wallet opens when you sign in. It holds simulated funds.</p>
        <Survives of={made} />
      </>
    );
  return (
    <>
      {second !== null ? (
        <>
          <p className="wl-small">
            This wallet requires the passkey you created on {day(since)}. If you don’t have it here, you can create a separate wallet.
          </p>
          <button
            type="button"
            className="press wl-main"
            data-first=""
            aria-busy={waits === 'second'}
            aria-disabled={busy || undefined}
            onClick={() => (busy ? undefined : then({ do: 'make a wallet', second: true }, 'second'))}
          >
            {waits === 'second' ? 'Creating wallet…' : 'Create wallet without a passkey'}
          </button>
          <button
            type="button"
            className="press quiet wl-main"
            aria-disabled={busy || undefined}
            onClick={() => (busy ? undefined : then({ do: 'connect a wallet', id: second }, 'first'))}
          >
            Use existing passkey
          </button>
          <p className="wl-small">This wallet opens when you sign in. Your original wallet stays on this list.</p>
        </>
      ) : (
        <p className="wl-small">
          Use your passkey to open this wallet.{keptBy ? ` ${keptBy} protects it. We never have its key.` : ''} On another device, use your
          saved Apple or Google passkey or scan the browser’s QR code with your phone.
        </p>
      )}
      <Survives of={made} />
      <Left of={made.left} />
      {backup.length > 0 || mail ? (
        <>
          <h2>{backedUp ? `A second way in, since ${day(backedUp)}` : 'Keep a second way in'}</h2>
          <ul>
            {backup.includes('second passkey') ? (
              <Line
                face={<Mark of="finger" />}
                name="Add a passkey"
                more="this device, or a security key"
                end={waits === 'passkey' ? 'Confirm in your browser…' : 'Add'}
                press={() => void give({ do: 'back up the wallet', with: 'second passkey' }, 'passkey')}
                off={busy}
              />
            ) : null}
            {mail && 'to' in mail ? (
              <Line
                face={<Mark of="mail" />}
                name="Let an email code back in"
                more={`to ${mail.to}, after a wait of ${spanOf(mail.waitSeconds)}`}
                end={waits === 'mail' ? 'Confirm in your browser…' : 'Turn on'}
                press={() => press({ do: 'back up the wallet', with: 'mail' }, 'mail')}
                off={busy}
              />
            ) : mail ? (
              <Line
                face={<Mark of="mail" />}
                name="An email code lets you back in"
                more={`to ${mail.on}, after a wait`}
                end={waits === 'mail' ? 'Confirm in your browser…' : 'Turn off'}
                press={() => press({ do: 'back up the wallet', with: 'no mail' }, 'mail')}
                off={busy}
              />
            ) : null}
            {backup.includes('key') ? (
              <Line
                face={<Mark of="key" />}
                name="Write down its key"
                more="opens it in any other wallet"
                end={waits === 'key' ? 'Confirm in your browser…' : 'Show it'}
                press={() => void give({ do: 'back up the wallet', with: 'key' }, 'key')}
                off={busy}
              />
            ) : null}
          </ul>
        </>
      ) : null}
      {mail && 'on' in mail && back === null ? (
        <>
          <h2>Lost the device with your passkey?</h2>
          <ul>
            <Line
              face={<Mark of="wallet" />}
              name="Get a new passkey by email"
              more="a wait begins, and every device of yours is told"
              end={waits === 'ask' ? 'Asking…' : 'Begin'}
              press={() => press({ do: 'get back into the wallet', step: 'ask' }, 'ask')}
              off={busy}
            />
          </ul>
        </>
      ) : null}
    </>
  );
}

function Key({ of, words, kept }: { of: Secret; words: string; kept(): void }): JSX.Element {
  const [said, say] = useState('Copy it');
  return (
    <>
      <p>{words} Whoever has it has your money. Write it down where only you look. We never have it, and this page forgets it now.</p>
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
