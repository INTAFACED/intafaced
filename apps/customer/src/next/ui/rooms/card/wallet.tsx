import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { cmp } from '../../../base/dec.ts';
import { moment } from '../../../base/moment.ts';
import type { CardPart, WalletCardView } from '../../../plug/rooms/card.ts';
import { cash } from '../../columns/figure.ts';
import { useNumber } from '../../columns/number.ts';
import { Plate } from './metal.tsx';
import { More } from './more.tsx';
import { goodMost } from './parts.tsx';

export function WalletChoice({ open }: { open?: (() => void) | undefined }) {
  return open ? (
    <button type="button" className="m-copy" onClick={open}>
      Wallet card
    </button>
  ) : null;
}

type PaneOf = ComponentType<{ className: string; label: string; children: ReactNode }>;
export function WalletRoom({
  engine,
  back,
  others,
  Pane,
  phone,
  shares = false,
}: {
  engine: CardPart;
  back?: (() => void) | undefined;
  /** Their older cards, a line each. Without one, `back` alone leads away from here. */
  others?: ReactNode;
  Pane: PaneOf;
  phone?: boolean;
  /** They came to share a card: its form is open, and on the phone it stands first. */
  shares?: boolean;
}) {
  const wallet = engine.walletCard!;
  const [view, show] = useState<WalletCardView | null>(null);
  const [error, say] = useState('');
  const [busy, setBusy] = useState(false);
  const [again, reload] = useState(0);
  const current = view?.current;
  const waiting = busy || !!view?.pending;
  useEffect(() => {
    let live = true;
    let next: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const seen = await wallet.read();
        if (!live) return;
        show(seen);
        if (seen.pending) next = setTimeout(read, 1500);
      } catch (e) {
        if (live) say(e instanceof Error ? e.message : 'Can’t read this card.');
      }
    }
    if (!busy) void read();
    return () => {
      live = false;
      clearTimeout(next);
    };
  }, [wallet, again, busy]);

  async function apply(perPayment: string, perDay: string, frozen: boolean) {
    if (!view || busy || (view.pending && (!frozen || current?.frozen))) return;
    setBusy(true);
    say('');
    try {
      show(await wallet.change(view, { perPayment, perDay, frozen }));
    } catch (e) {
      say(e instanceof Error ? e.message : 'Check your card before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={phone ? 'cdp' : engine.moreCards ? 'cd three' : 'cd first'}>
      {phone && shares ? <More engine={engine} Pane={Pane} shares /> : null}
      <Pane className="cd-card" label="Wallet card">
        <Plate
          engine={engine}
          name="Wallet"
          card={
            view && current ? { panTail: view.cardId.slice(-4).toUpperCase(), status: current.frozen ? 'frozen' : 'active' } : undefined
          }
        />
        {current ? (
          <div className="cd-under">
            <div className="cd-can">
              <h2>{current.frozen ? 'Frozen' : 'Wallet card'}</h2>
              <p className="rk-note">
                {`${cash(current.spent)} spent in the last 24 hours`}
                {current.frees ? ` · more left from ${moment(Date.parse(current.frees), Date.now())}` : ''}
              </p>
            </div>
            <button
              type="button"
              className={current.frozen ? 'cd-act on' : 'cd-act'}
              disabled={busy || (view?.pending && current.frozen)}
              onClick={() => void apply(current.perPayment, current.perDay, !current.frozen)}
            >
              {current.frozen ? 'Unfreeze' : 'Freeze'}
            </button>
          </div>
        ) : null}
      </Pane>
      <Pane className="cd-tells" label="Wallet card limits">
        <h2>Wallet card limits</h2>
        <p className="rk-note">Set limits or freeze this card. You approve each change in your wallet.</p>
        {view ? <Limits key={current?.version ?? 'new'} view={view} busy={waiting} apply={apply} /> : null}
        {error ? (
          <p role="alert" className="rk-warn">
            {error}{' '}
            <button
              className="m-copy"
              type="button"
              onClick={() => {
                say('');
                reload((x) => x + 1);
              }}
            >
              Check again
            </button>
          </p>
        ) : waiting || !view ? (
          <p role="status" className="rk-note">
            {busy ? 'Waiting for your wallet' : view?.pending ? 'Waiting for confirmation' : 'Reading your card'}
          </p>
        ) : null}
        {others ? (
          <>
            <h2>Other cards</h2>
            {others}
          </>
        ) : back ? (
          <button type="button" className="m-copy" onClick={back}>
            Other cards
          </button>
        ) : null}
      </Pane>
      {phone && shares ? null : <More engine={engine} Pane={Pane} shares={shares} />}
    </div>
  );
}

function Limit({ label, value, set }: { label: string; value: string; set(next: string): void }) {
  const typed = useNumber(value, set, { group: true });
  return (
    <label className="rk-field">
      <span>{label} · $</span>
      <input aria-label={label} inputMode="decimal" autoComplete="off" value={typed.value} onChange={typed.onChange} onBlur={typed.left} />
    </label>
  );
}

function Limits({
  view: { current },
  busy,
  apply,
}: {
  view: WalletCardView;
  busy: boolean;
  apply(a: string, b: string, c: boolean): Promise<void>;
}) {
  const [one, setOne] = useState(current?.perPayment ?? '');
  const [day, setDay] = useState(current?.perDay ?? '');
  const valid = goodMost(one) && goodMost(day);
  const wrong = valid && cmp(one, day) > 0;
  const same = current && valid && cmp(one, current.perPayment) === 0 && cmp(day, current.perDay) === 0;
  return (
    <>
      <Limit label="Per purchase" value={one} set={setOne} />
      <Limit label="Per day" value={day} set={setDay} />
      {wrong ? (
        <p className="rk-warn" role="alert">
          The daily limit must cover one purchase.
        </p>
      ) : null}
      <button
        className="press"
        type="button"
        disabled={busy || !valid || wrong || !!same}
        onClick={() => void apply(one, day, current?.frozen ?? false)}
      >
        {current ? 'Save limits' : 'Create wallet card'}
      </button>
    </>
  );
}
