/** Shop passes on both sizes: the ones somebody has, the shops, the form for a new one, and one pass with its code. */
import { useCallback, useEffect, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { saysOf, type SpendState } from '@intafaced/money-contract/ways';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { usd } from '../../../base/cents.ts';
import { cmp, isZero, min, sub } from '../../../base/dec.ts';
import { useFreeze } from '../../../base/frozen.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec } from '../../../plug.ts';
import type { Pass, PassesPart, PassShop } from '../../../plug/rooms/passes.ts';
import { Sign, usePlug } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import type { Page } from '../../columns/trail.ts';
import { FROZEN } from '../../pay/words.ts';
import { afterSays, canUse, Letter, ReceiptNo, Sum, useAsked, useOne } from '../family.tsx';
import { localAmount } from '../pay/local-amount.ts';
import { fromSays, RaiseLimit, useOwnWallet } from '../pay/pay-from.tsx';
import { Bring } from '../pay/bring.tsx';
import { ASKED, useAsking, WalletAsking, WalletCut } from '../../pay/wallet-asks.tsx';
import type { HoldOf } from '../pay/shop-pay.tsx';
import { Top } from '../pay/shop-top.tsx';
import { Barcode, inFours } from './barcode.tsx';
import { choicesFor, sellsSays, type Choice } from './choose.ts';
import { AtTill } from './till.tsx';
import '../pay/pay.css';
import '../pay/shop-pay.css';
import './passes.css';

export const TELLS = 'For a shop that doesn’t take us: a pass for what you buy, out of your wallet, with a code for its till.';
const STATE: Readonly<Record<SpendState, string>> = {
  to_sign: 'Not paid yet',
  sending: 'Paying',
  held: 'Getting the pass',
  paid: 'Ready',
  returned: 'Money back',
  missed: 'Not paid',
  unclear: 'Checking',
};
const isOver = (state: SpendState): boolean => state === 'paid' || state === 'returned' || state === 'missed';
/** Codes that are fetched ahead, so that they are there when the connection isn't. */
const AHEAD = 12;

export const useSignedIn = ({ owner }: PassesPart): string | null => useSyncExternalStore(owner.watch, owner.read, owner.read);
const useAll = ({ all }: PassesPart) => useLive(all);
/** A shop's cellar has no reception: the codes of whatever can still be used come along with the list. */
export function useAhead(engine: PassesPart): void {
  const now = useAll(engine),
    ids =
      'value' in now
        ? now.value
            .filter((one) => !isZero(one.left))
            .slice(0, AHEAD)
            .map((one) => one.id)
            .join(' ')
        : '';
  useEffect(() => {
    // It is asked for again when its page opens, and that page says what is wrong.
    for (const id of ids.split(' ').filter(Boolean)) void engine.code(id).catch(() => undefined);
  }, [engine, ids]);
}

const lineOf = (one: Pass): string =>
  one.state !== 'paid'
    ? STATE[one.state]
    : isZero(one.left)
      ? `Used up · ${dayDate(Date.parse(one.createdAt))}`
      : `${dayDate(Date.parse(one.createdAt))}, ${clockTime(Date.parse(one.createdAt))}`;
/** Those that can be used come first, as the service gives them. */
export function Yours({ engine, to, none }: { engine: PassesPart; to(at: string): void; none?: string }): JSX.Element | null {
  const now = useAll(engine);
  if (!('value' in now)) return <p className="rk-note ps-pad">{now.is === 'loading' ? 'Loading your passes' : now.why}</p>;
  if (!now.value.length) return none ? <p className="rk-note ps-pad">{none}</p> : null;
  return (
    <div className="ps-list">
      {now.value.map((one) => (
        <button key={one.id} type="button" className="py-hit" onClick={() => to(one.id)}>
          <Letter of={one.shop} dim={isOver(one.state) && isZero(one.left)} />
          <span>
            <b>{one.shop}</b>
            <small>{lineOf(one)}</small>
          </span>
          <span className="ps-left">
            <b>{cash(one.state === 'paid' ? one.left : one.face)}</b>
            {one.state === 'paid' && !isZero(one.left) ? <small>left</small> : null}
          </span>
          <Sign of="go" />
        </button>
      ))}
    </div>
  );
}
const useShops = (engine: PassesPart) =>
  useAsked(
    useCallback(() => engine.shops(), [engine]),
    null,
  );
export function Shops({ engine, to }: { engine: PassesPart; to(at: string): void }): JSX.Element {
  const asked = useShops(engine);
  if (!asked.is)
    return asked.lost === null ? (
      <p className="rk-note ps-pad">Loading the shops</p>
    ) : (
      <div className="ps-pad">
        <p className="rk-note">The shops can’t be read right now.</p>
        <button type="button" className="m-copy" onClick={() => void asked.again()}>
          Check again
        </button>
      </div>
    );
  return asked.is.length ? (
    <div className="ps-list">
      {asked.is.map((shop) => (
        <button key={shop.id} type="button" className="py-hit" onClick={() => to(`shop/${shop.id}`)}>
          <Letter of={shop.name} />
          <span>
            <b>{shop.name}</b>
            <small>{shop.about}</small>
          </span>
          <Sign of="go" />
        </button>
      ))}
    </div>
  ) : (
    <p className="rk-note ps-pad">No shop sells a pass here right now. Passes you have still work.</p>
  );
}

const Row = ({ name, children }: { name: string; children: ReactNode }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);
interface FormProps {
  readonly engine: PassesPart;
  readonly to: (at: string) => void;
  readonly hold: HoldOf;
  /** Money that comes over from trading or Spending first: its review, over this form. */
  readonly bring: (page: Page) => void;
}
export function Buy({ id, ...rest }: FormProps & { id: string; said?: string | undefined }): JSX.Element {
  const asked = useShops(rest.engine),
    shop = asked.is?.find((one) => one.id === id),
    back = (): void => rest.to('');
  return shop ? (
    <Form key={shop.id} shop={shop} {...rest} />
  ) : (
    <>
      <Top title="Shop pass" press={back} words="Cancel" />
      <p className="rk-note" role="status">
        {asked.is
          ? 'This shop sells no pass any more. Nothing was paid.'
          : asked.lost === null
            ? 'Loading the shop'
            : 'The shops can’t be read right now. Nothing was paid.'}
      </p>
      {asked.lost === null ? null : (
        <button type="button" className="press" onClick={() => void asked.again()}>
          Check again
        </button>
      )}
    </>
  );
}
const choiceSays = ({ toPay, stays }: Choice): string =>
  toPay ? `${cash(toPay)} still to pay at the till` : stays ? `${cash(stays)} stays on the pass` : 'The whole price';
/** `said`: the price, where somebody typed it with the shop's name in Pay. */
function Form({ engine, shop, said = '', to, hold, bring }: FormProps & { shop: PassShop; said?: string | undefined }): JSX.Element {
  const [typed, type] = useState(said),
    [picked, pick] = useState<Dec | null>(null),
    // One number for this form. A second press, or one after a lost answer, is the same pass again.
    [id, renew] = useState(() => crypto.randomUUID()),
    { busy, bad, run, hush } = useOne(),
    frozen = useFreeze(usePlug()),
    wallet = useOwnWallet('pass'),
    asks = useAsking(),
    price = localAmount(typed, 'USD'),
    choices = price ? choicesFor(shop, price) : [],
    // What was picked for another price counts only while this one has it, too.
    of = choices.find((one) => one.face === picked) ?? choices[0] ?? null,
    no = frozen ? FROZEN : of ? wallet.no(of.face) : null,
    lacks = of && wallet.has && cmp(of.face, wallet.has) > 0 ? sub(of.face, wallet.has) : null,
    ready = !!price && !!of && !busy && frozen === false && no === null;
  const buy = (): void =>
    void run('buy', async () => {
      if (!ready || !price || !of) return;
      try {
        await engine.buy(id, { shop, price, face: of.face });
      } catch (error) {
        // Only a clear no leaves the form open, and the next press is a new pass. After anything else the pass itself is looked up.
        if (error instanceof Error && error.name === 'PassNo') {
          renew(crypto.randomUUID());
          throw error;
        }
      }
      to(id);
    });
  return (
    <>
      <Top title={shop.name} press={() => to('')} words="Cancel" />
      <label className="py-much">
        <span>$</span>
        <input
          aria-label="Price at the till, in dollars"
          inputMode="decimal"
          placeholder="0"
          autoComplete="off"
          maxLength={12}
          disabled={!!busy}
          value={typed}
          onChange={(e) => {
            hush();
            type(e.target.value);
          }}
        />
      </label>
      <p className="rk-note">
        {typed && !price ? 'Enter an amount with at most two decimals.' : `${sellsSays(shop)}. Type the price at the till.`}
      </p>
      {choices.length && choices[0]!.toPay === null && choices[0]!.stays === null ? null : choices.length ? (
        <div className="ps-none">
          <p>{`No pass for exactly ${cash(price)}. The nearest:`}</p>
          <div className="rk-pick" role="radiogroup" aria-label="Pass">
            {choices.map((one) => (
              <button
                key={one.face}
                type="button"
                role="radio"
                aria-checked={one === of}
                disabled={!!busy}
                onClick={() => {
                  hush();
                  pick(one.face);
                }}
              >
                <span>
                  <b>{cash(one.face)}</b>
                  <small>{choiceSays(one)}</small>
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : price ? (
        <p className="rk-warn">This shop has no pass near {cash(price)}.</p>
      ) : null}
      {of ? (
        <dl className="py-sums">
          <Row name="You pay now">
            <b>{cash(of.face)}</b>
          </Row>
          <Row name="Fee">None</Row>
          {of.toPay ? <Row name="Still to pay at the till">{cash(of.toPay)}</Row> : null}
          {of.stays ? <Row name="Stays on the pass">{cash(of.stays)}</Row> : null}
          {/* What it lacks stands below, once. */}
          <Row name={fromSays(wallet)}>{lacks ? canUse(wallet.has) : afterSays(wallet.has, of.face).words}</Row>
        </dl>
      ) : null}
      {of ? <p className="rk-note">A pass works only in this shop, and isn’t paid back once it is ready.</p> : null}
      {no && !(wallet.shut && !frozen) ? <p className="rk-warn">{no}</p> : null}
      {of && !frozen && !wallet.tooMuch(of.face) ? <RaiseLimit costs={of.face} /> : null}
      {bad ? (
        <p className="rk-warn" role="alert">
          {bad}
        </p>
      ) : null}
      {lacks && !frozen ? <Bring goes={bring} needs={lacks} /> : null}
      {wallet.shut && !frozen ? (
        <WalletCut words={wallet.shut} />
      ) : (
        <>
          <WalletAsking />
          {hold({ off: !ready, go: buy, words: busy ? (asks ? ASKED : 'Paying…') : of ? `Hold to pay ${cash(of.face)}` : 'Hold to pay' })}
        </>
      )}
    </>
  );
}

/** One pass: its code while it is worth something, and what became of it else. */
export function One({ engine, id, back }: { engine: PassesPart; id: string; back(): void }): JSX.Element {
  const [every, set] = useState<number | null>(1_000),
    asked = useAsked(
      useCallback(async () => {
        const now = await engine.look(id);
        set(now && !isOver(now.state) ? 1_000 : 15_000);
        return now;
      }, [engine, id]),
      every,
    ),
    listed = useAll(engine),
    // The list and this page say one thing: the newest word on a pass stands in the list too, and only an unsigned one isn't there.
    one = ('value' in listed ? listed.value.find((is) => is.id === id) : undefined) ?? asked.is ?? engine.lies(id)?.pass;
  if (!one)
    return (
      <>
        <Top title="Shop pass" press={back} words="Done" />
        <p className="rk-note" role="status">
          {asked.is === null
            ? 'This pass isn’t here.'
            : asked.lost === null
              ? 'Loading the pass'
              : 'This pass can’t be read right now. Don’t buy it again.'}
        </p>
      </>
    );
  return (
    <>
      <Top title={one.shop} press={back} words="Done" />
      {one.state === 'paid' ? (
        <Ready key={one.used} engine={engine} pass={one} lost={asked.lost !== null} again={asked.again} />
      ) : (
        <>
          <Sum>{cash(one.face)}</Sum>
          <p className="py-state" role="status">
            {STATE[one.state]}
          </p>
          <p className="rk-note">{saysOf('pass', one.state, one.shop)}</p>
          {asked.lost !== null && !isOver(one.state) ? <p className="rk-note">No response right now. Don’t buy this again.</p> : null}
        </>
      )}
      <ReceiptNo of={id} />
    </>
  );
}
function Ready({ engine, pass, lost, again }: { engine: PassesPart; pass: Pass; lost: boolean; again(): Promise<void> }): JSX.Element {
  const [atTill, show] = useState(false),
    [changes, change] = useState(false),
    [seen, see] = useState(!isZero(pass.left)),
    [every, set] = useState<number | null>(3_000),
    asked = useAsked(
      useCallback(
        () =>
          engine.code(pass.id).then(
            (is) => {
              set(null);
              return { is };
            },
            (why: unknown) => ({ no: why instanceof Error ? why.message : '' }),
          ),
        [engine, pass.id],
      ),
      // A moment after it is paid another server may not have heard of that yet.
      every,
    ),
    { busy, bad, run } = useOne(),
    code = asked.is && 'is' in asked.is ? asked.is.is : (engine.lies(pass.id)?.code ?? null),
    // What they bought it for, or all of it where the price was more.
    { price: bill } = pass,
    paid = min(bill, pass.face),
    save = (used: Dec): void =>
      void run('used', async () => {
        await engine.used(pass, used);
        await again();
      });
  return (
    <>
      <div className="ps-worth">
        <Sum>{cash(pass.left)}</Sum>
        <p>{isZero(pass.used) ? 'on this pass' : `left of ${cash(pass.face)}, as you entered it`}</p>
      </div>
      {seen ? (
        code ? (
          <button type="button" className="ps-code" aria-label="Show at the till" onClick={() => show(true)}>
            <Barcode code={code} />
            <strong>{inFours(code)}</strong>
          </button>
        ) : (
          <p className="rk-note" role="status">
            {asked.is && 'no' in asked.is ? (asked.is.no ?? 'The code can’t be read right now.') : 'Loading the code'}
          </p>
        )
      ) : (
        <button type="button" className="m-copy" onClick={() => see(true)}>
          Show the code
        </button>
      )}
      {seen && code ? (
        <button type="button" className="press" onClick={() => show(true)}>
          Show at the till
        </button>
      ) : null}
      {seen && !code && asked.is && 'no' in asked.is ? (
        <button type="button" className="press quiet" onClick={() => void asked.again()}>
          Check again
        </button>
      ) : null}
      {lost ? <p className="rk-note">No connection. The code stays here while this page is open.</p> : null}
      {cmp(bill, pass.face) > 0 && isZero(pass.used) ? (
        <p className="rk-note">{`${cash(sub(bill, pass.face))} of the ${cash(bill)} is still to pay at the till.`}</p>
      ) : null}
      {changes ? (
        <Change pass={pass} off={!!busy} save={save} back={() => change(false)} />
      ) : (
        <div className="ps-used">
          {isZero(pass.used) ? (
            <button type="button" className="press quiet" disabled={!!busy} onClick={() => save(paid)}>
              {busy ? 'Saving…' : `I paid ${cash(paid)} with it`}
            </button>
          ) : null}
          <button type="button" className="m-copy" disabled={!!busy} onClick={() => change(true)}>
            Update from receipt
          </button>
        </div>
      )}
      {bad ? (
        <p className="rk-warn" role="alert">
          {bad}
        </p>
      ) : null}
      {atTill && code ? <AtTill pass={pass} code={code} close={() => show(false)} /> : null}
    </>
  );
}
/** As the shop's receipt says it. */
function Change({ pass, off, save, back }: { pass: Pass; off: boolean; save(used: Dec): void; back(): void }): JSX.Element {
  const [typed, type] = useState(''),
    left = /^0+(?:[.,]0{1,2})?$/.test(typed.trim()) ? '0' : localAmount(typed, 'USD'),
    over = left !== null && cmp(left, pass.face) > 0;
  return (
    <form
      className="ps-change"
      onSubmit={(e) => {
        e.preventDefault();
        if (left !== null && !over && !off) save(sub(pass.face, left));
      }}
    >
      <label className="rk-field">
        <span>Left on it $</span>
        <input
          inputMode="decimal"
          autoComplete="off"
          maxLength={12}
          placeholder={usd(pass.left, { bare: true })}
          value={typed}
          onChange={(e) => type(e.target.value)}
        />
      </label>
      <button type="submit" className="press" disabled={off || left === null || over}>
        {off ? 'Saving…' : 'Save'}
      </button>
      <button type="button" className="m-copy" onClick={back}>
        Cancel
      </button>
      {over ? <p className="rk-warn">{`This pass was worth ${cash(pass.face)}.`}</p> : null}
      <p className="rk-note">This only records what is left, as your receipt says it. No money moves.</p>
    </form>
  );
}
