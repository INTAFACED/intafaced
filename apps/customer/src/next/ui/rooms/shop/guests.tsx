/** Why a shop joins: what it gives for somebody who has never paid there, when, and the most of it. Who they are is never said here. */
import { useCallback, useState, type JSX } from 'react';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { ZONES, zoneHere } from '../../../base/offer-hours.ts';
import { wholeRupiah } from '../../../base/rupiah.ts';
import type { Guests, GuestOffer, NewGuest, OfferHours, ShopPart } from '../../../plug/rooms/shop.ts';
import { Chips, useAsked, useOne } from '../family.tsx';
import { useShopMoney, type ShopMoney } from './money.tsx';
import { RupiahIn } from './rupiah-in.tsx';

/** A smaller week wouldn't cover one bill that customers are shown the shop for. */
const LEAST = '5000';
const when = (one: NewGuest, { say, date }: ShopMoney): string => {
  if (one.state === 'none') return say('Given back, so it costs nothing');
  if (one.state === 'owed') return say('Still owed, because it couldn’t be taken yet');
  const day = date(dayDate(Number(one.takenMs)), Number(one.takenMs));
  return one.state === 'taken' ? say('Taken on {day}', { day }) : say('Will be taken on {day}', { day });
};
const hoursIn = ({ from, to, zone }: OfferHours, { say }: ShopMoney): string =>
  from === to ? say('all day') : say('{from} to {to}, {zone}', { from, to, zone: say(ZONES[zone]) });
export function NewGuests({ guests }: { guests: readonly NewGuest[] }): JSX.Element | null {
  const m = useShopMoney(),
    { say, show, date } = m;
  return guests.length ? (
    <section aria-label={say('New guests')}>
      <ul className="till-new">
        {guests.map((one) => (
          <li key={one.receipt}>
            <span>
              <b>{say('New guest · {amount}', { amount: show(one.minor) })}</b>
              <small>
                {date(dayDate(Number(one.atMs)), Number(one.atMs))}, {clockTime(Number(one.atMs))}
              </small>
            </span>
            <span>
              <b>{show(one.cost)}</b>
              <small>{when(one, m)}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;
}

const QUIET = { from: '14:00', to: '17:00' };
function Offer({ engine, offer, again }: { engine: ShopPart; offer: GuestOffer | null; again(): Promise<unknown> }): JSX.Element {
  const m = useShopMoney(),
    { say, heard, show } = m,
    isAllDay = !!offer && offer.from === offer.to,
    [hours, pick] = useState<'quiet' | 'all'>(isAllDay ? 'all' : 'quiet'),
    [from, begin] = useState(offer && !isAllDay ? offer.from : QUIET.from),
    [to, end] = useState(offer && !isAllDay ? offer.to : QUIET.to),
    [typed, type] = useState(offer ? offer.most : ''),
    { busy, bad, run, hush } = useOne(),
    most = wholeRupiah(typed),
    enough = !!most && BigInt(most) >= BigInt(LEAST),
    zone = offer?.zone ?? zoneHere(),
    next = hours === 'all' ? { from: '00:00', to: '00:00', zone } : { from, to, zone },
    fits = hours === 'all' || (!!from && !!to && from !== to),
    isSame = !!offer?.on && most === offer.most && next.from === offer.from && next.to === offer.to,
    save = async (asked: Parameters<ShopPart['offer']>[0]): Promise<void> => {
      await engine.offer(asked);
      await again();
    },
    time = (words: string, value: string, set: (to: string) => void): JSX.Element => (
      <label>
        {words}
        <input
          type="time"
          disabled={!!busy}
          value={value}
          onChange={(e) => {
            hush();
            set(e.target.value);
          }}
        />
      </label>
    );
  return (
    <>
      {offer?.on ? (
        <>
          <p role="status">
            {say('On, {hours}. {spent} of {most} used in the last seven days.', {
              hours: hoursIn(offer, m),
              spent: show(offer.spent),
              most: show(offer.most),
            })}
          </p>
          <button
            type="button"
            className="press quiet"
            disabled={!!busy}
            onClick={() => void run('stop', () => save({ ...offer, on: false }))}
          >
            {say(busy === 'stop' ? 'Stopping…' : 'Stop')}
          </button>
        </>
      ) : offer ? (
        <p role="status">{say('Stopped. What you promised to earlier new guests stays.')}</p>
      ) : null}
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (most && enough && fits && !isSame) void run('save', () => save({ ...next, on: true, most }));
        }}
      >
        <Chips
          label={say('When')}
          of={[
            ['quiet', say('Quiet hours')],
            ['all', say('All day')],
          ]}
          on={hours}
          set={(to) => {
            hush();
            pick(to);
          }}
        />
        {hours === 'quiet' ? (
          <>
            <div className="till-hours">
              {time(say('From'), from, begin)}
              {time(say('To'), to, end)}
            </div>
            <p>{say(ZONES[zone])}</p>
          </>
        ) : null}
        <label>
          {say('At most in seven days')}
          <RupiahIn
            label={say('{what} in rupiah', { what: say('At most in seven days') })}
            value={typed}
            busy={!!busy}
            set={(to) => {
              hush();
              type(to);
            }}
          />
        </label>
        {typed && !enough ? <p role="alert">{say('Use whole rupiah, at least {amount}.', { amount: show(LEAST) })}</p> : null}
        {bad ? <p role="alert">{heard(bad)}</p> : null}
        <button className={isSame ? 'press quiet' : 'press'} disabled={isSame || !enough || !fits || !!busy}>
          {say(busy === 'save' ? 'Saving…' : offer?.on ? 'Save changes' : 'Switch on')}
        </button>
      </form>
    </>
  );
}
export function GuestsPage({ engine, back }: { engine: ShopPart; back(): void }): JSX.Element {
  const asked = useAsked<Guests>(
      useCallback(() => engine.guests(), [engine]),
      10_000,
    ),
    { is, lost, again } = asked,
    { say } = useShopMoney();
  return (
    <>
      <header>
        <h2>{say('New guests')}</h2>
        <p>{say('New guests pay, you give 10% of their first bill: half to them, half to us.')}</p>
        <p className="rk-note">{say('Taken after seven days. Nothing for regulars or a bill you give back.')}</p>
      </header>
      {is ? (
        <>
          <Offer
            key={JSON.stringify([is.offer?.on, is.offer?.most, is.offer?.from, is.offer?.to])}
            {...{ engine, again }}
            offer={is.offer}
          />
          <NewGuests guests={is.guests} />
        </>
      ) : (
        <p role="status">{say(lost === null ? 'Opening…' : 'Can’t read this right now. Keep this page open.')}</p>
      )}
      <button type="button" className="till-back" onClick={back}>
        {say('Back to the till')}
      </button>
    </>
  );
}
