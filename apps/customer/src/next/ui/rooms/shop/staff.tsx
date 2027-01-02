/** Who works at the till: the owner adds them and says who manages, a manager removes cashiers, and each begins on their own phone with a link and a PIN. */
import { useState, type JSX } from 'react';
import type { Cashier, Limits, ShopPart } from '../../../plug/rooms/shop.ts';
import { useOne } from '../family.tsx';
import { Code } from '../till/ticket.tsx';
import { MoneyIn, Typed, useShopMoney } from './money.tsx';
import { named, WHO } from './who.tsx';

/** The end of a cashier's own address in this room. */
export const WORK = 'work-';
const linkOf = (id: string, usd: boolean): string => `${location.origin}/my/${usd ? 'till' : 'shop'}/${WORK}${id}`;
const isPin = (typed: string): boolean => /^\d{6,8}$/.test(typed);

function Pin({ value, set, busy, shown }: { value: string; set(to: string): void; busy: boolean; shown?: boolean }): JSX.Element {
  return (
    <label>
      PIN
      <input
        type={shown ? 'text' : 'password'}
        inputMode="numeric"
        autoComplete="off"
        maxLength={8}
        placeholder={useShopMoney().say('6 to 8 digits')}
        disabled={busy}
        value={value}
        onChange={(e) => set(e.target.value.replace(/\D/g, ''))}
      />
    </label>
  );
}

/** How much managers give back without the owner. Nothing until both are set. */
function GiveLimits({ engine, limits, again }: { engine: ShopPart; limits: Limits | null; again(): Promise<unknown> }): JSX.Element {
  const m = useShopMoney(),
    { say, heard, show } = m,
    [one, setOne] = useState(() => (limits ? m.typed(limits.one) : '')),
    [day, setDay] = useState(() => (limits ? m.typed(limits.day) : '')),
    { busy, bad, run, hush } = useOne(),
    ofOne = m.read(one),
    inDay = m.read(day),
    isOver = !!ofOne && !!inDay && BigInt(ofOne) > BigInt(inDay),
    isSame = !!limits && ofOne === limits.one && inDay === limits.day,
    save = async (most: Pick<Limits, 'one' | 'day'> | null): Promise<void> => {
      await engine.limits(most);
      await again();
    },
    amount = (label: 'At most for one sale' | 'At most in 24 hours', value: string, set: (to: string) => void): JSX.Element => {
      const write = (to: string): void => {
        hush();
        set(to);
      };
      return (
        <>
          <label>
            {say(label)}
            <MoneyIn label={label} value={value} busy={!!busy} set={write} />
          </label>
          <Typed value={value} set={write} busy={!!busy} />
        </>
      );
    };
  return (
    <section className="till-limits" aria-label={say('Refunds by managers')}>
      <h3>{say('Refunds by managers')}</h3>
      <p role="status">
        {limits
          ? say('{used} of {most} given back in the last 24 hours.', { used: show(limits.used), most: show(limits.day) })
          : say('They give nothing back until you set both amounts.')}
      </p>
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (ofOne && inDay && !isOver && !isSame) void run('save', () => save({ one: ofOne, day: inDay }));
        }}
      >
        {amount('At most for one sale', one, setOne)}
        {amount('At most in 24 hours', day, setDay)}
        {isOver ? <p role="alert">{say('One sale can’t be more than the amount for 24 hours.')}</p> : null}
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        <button className={isSame ? 'press quiet' : 'press'} disabled={!ofOne || !inDay || isOver || isSame || !!busy}>
          {say(busy === 'save' ? 'Saving…' : 'Save')}
        </button>
        {limits ? (
          <button type="button" className="till-back" disabled={!!busy} onClick={() => void run('stop', () => save(null))}>
            {say(busy === 'stop' ? 'Saving…' : 'No refunds by managers')}
          </button>
        ) : null}
      </form>
    </section>
  );
}

export function Cashiers({
  engine,
  hands = '',
  staff,
  limits,
  manages,
  again,
  back,
}: {
  engine: ShopPart;
  /** What their link says behind its #, where no server sees it. */ hands?: string | undefined;
  staff: readonly Cashier[];
  /** Undefined: this shop's service knows none yet. */ limits?: Limits | null | undefined;
  /** A manager reads this: no link, no PIN, and nobody new. */ manages: boolean;
  again(): Promise<unknown>;
  back(): void;
}): JSX.Element {
  const [name, call] = useState(''),
    [pin, set] = useState(''),
    // One number until it is saved, so a second press after a lost answer stays one cashier.
    [id, next] = useState(() => crypto.randomUUID()),
    [open, show] = useState<string | null>(null),
    { busy, bad, run, hush } = useOne(),
    { say, heard, usd } = useShopMoney(),
    who = name.trim(),
    one = staff.find((each) => each.id === open);
  if (one)
    return (
      <>
        <header>
          <h2 translate="no">{one.name}</h2>
          <p>
            {manages
              ? say('Removed, they are out at once. Only the owner can add them again.')
              : named(
                  say(
                    '{name} opens this link on their own phone, signs in with an INTAFACED account of their own, or creates one, and types the PIN you chose.',
                    { name: WHO },
                  ),
                  [one.name],
                )}
          </p>
        </header>
        {manages ? null : (
          <>
            <Code url={linkOf(one.id, usd) + hands} words={say('Or scan it with the camera.')} />
            <p>
              {usd
                ? say('A manager also reads every sale, closes the day and removes cashiers.')
                : say('A manager also reads every sale, closes the day, removes cashiers and gives back what you allow.')}
            </p>
            <button
              type="button"
              className="till-back"
              disabled={!!busy}
              onClick={() =>
                void run('role', async () => {
                  await engine.role(one.id, one.manages ? 'cashier' : 'manager');
                  await again();
                })
              }
            >
              {busy === 'role'
                ? say('Saving…')
                : named(one.manages ? say('Make {name} a cashier', { name: WHO }) : say('Make {name} a manager', { name: WHO }), [
                    one.name,
                  ])}
            </button>
          </>
        )}
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        <button
          type="button"
          className="till-back"
          disabled={!!busy}
          onClick={() =>
            void run('remove', async () => {
              await engine.dismiss(one.id);
              await again();
              show(null);
            })
          }
        >
          {busy === 'remove' ? say('Removing…') : named(say('Remove {name}', { name: WHO }), [one.name])}
        </button>
        <button type="button" className="till-back" onClick={() => show(null)}>
          {say('All cashiers')}
        </button>
      </>
    );
  return (
    <>
      <header>
        <h2>{say('Cashiers')}</h2>
        <p>
          {!manages
            ? say('They take payments and see their own sales. Nothing else in your account opens for them.')
            : staff.length
              ? say('Press a name to remove somebody.')
              : say('No cashiers.')}
        </p>
      </header>
      {staff.length ? (
        <ul className="till-staff">
          {staff.map((each) => (
            <li key={each.id}>
              <button
                type="button"
                onClick={() => {
                  hush();
                  show(each.id);
                }}
              >
                <b translate="no">{each.name}</b>
                <span>{[each.manages ? say('Manager') : '', manages ? '' : say('Link')].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {!manages && limits !== undefined && staff.some((each) => each.manages) ? (
        <GiveLimits key={`${limits?.one} ${limits?.day}`} engine={engine} limits={limits} again={again} />
      ) : null}
      {manages ? null : (
        <form
          className="till-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (who && isPin(pin))
              void run('hire', async () => {
                await engine.hire({ id, name: who, pin });
                await again();
                call('');
                set('');
                next(crypto.randomUUID());
                show(id);
              });
          }}
        >
          <label>
            {say('Name')}
            <input
              maxLength={40}
              translate="no"
              placeholder={usd ? say('Alex') : 'Made'}
              autoComplete="off"
              disabled={!!busy}
              value={name}
              onChange={(e) => {
                hush();
                next(crypto.randomUUID());
                call(e.target.value);
              }}
            />
          </label>
          <Pin
            shown
            value={pin}
            busy={!!busy}
            set={(to) => {
              hush();
              next(crypto.randomUUID());
              set(to);
            }}
          />
          {bad ? <p role="alert">{heard(bad)}</p> : null}
          <button className="press" disabled={!who || !isPin(pin) || !!busy}>
            {say(busy ? 'Adding…' : 'Add cashier')}
          </button>
        </form>
      )}
      <button type="button" className="till-back" onClick={back}>
        {say('Back to the till')}
      </button>
    </>
  );
}

/** What a cashier's link opens. */
export function Begin({ engine, staff, done }: { engine: ShopPart; staff: string; done(): Promise<void> }): JSX.Element {
  const [pin, set] = useState(''),
    { busy, bad, run, hush } = useOne(),
    { say, heard } = useShopMoney();
  return (
    <>
      <header>
        <h2>{say('Open the till')}</h2>
        <p>{say('Type the PIN that the shop’s owner gave you. It lasts twelve hours on this phone.')}</p>
      </header>
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (isPin(pin))
            void run('enter', async () => {
              try {
                await engine.enter(staff, pin);
              } finally {
                set('');
              }
              await done();
            });
        }}
      >
        <Pin
          value={pin}
          busy={!!busy}
          set={(to) => {
            hush();
            set(to);
          }}
        />
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        <button className="press" disabled={!isPin(pin) || !!busy}>
          {say(busy ? 'Opening…' : 'Open the till')}
        </button>
      </form>
    </>
  );
}
