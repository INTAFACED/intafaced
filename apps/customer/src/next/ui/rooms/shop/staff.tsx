/** Who works at the till: the owner adds them and says who manages, a manager removes cashiers, and each begins on their own phone with a link and a PIN. */
import { useState, type JSX } from 'react';
import type { Cashier, ShopPart } from '../../../plug/rooms/shop.ts';
import { useOne } from '../family.tsx';
import { Code } from '../till/ticket.tsx';
import { useShopMoney } from './money.tsx';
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

export function Cashiers({
  engine,
  hands = '',
  staff,
  manages,
  again,
  back,
}: {
  engine: ShopPart;
  /** What their link says behind its #, where no server sees it. */ hands?: string | undefined;
  staff: readonly Cashier[];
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
            <p>{say('A manager also reads every sale, closes the day and removes cashiers.')}</p>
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
              placeholder="Made"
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
