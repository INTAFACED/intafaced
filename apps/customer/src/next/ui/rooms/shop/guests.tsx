/** Why a shop joins: what it gives for somebody who has never paid there, when, and the most of it. Who they are is never said here. */
import { useCallback, useState, type JSX } from 'react';
import { clockTime, dayDate } from '../../../../shared/time.ts';
import { hoursSay, ZONES, zoneHere } from '../../../base/offer-hours.ts';
import { rupiah, wholeRupiah } from '../../../base/rupiah.ts';
import type { Guests, GuestOffer, NewGuest, ShopPart } from '../../../plug/rooms/shop.ts';
import { Chips, useAsked, useOne } from '../family.tsx';

/** A smaller week wouldn't cover one bill that customers are shown the shop for. */
const LEAST = '5000';
const when = (one: NewGuest): string => {
  if (one.state === 'none') return 'Given back, so it costs nothing';
  if (one.state === 'owed') return 'Still owed, because it couldn’t be taken yet';
  return `${one.state === 'taken' ? 'Taken' : 'Will be taken'} on ${dayDate(Number(one.takenMs))}`;
};
export const NewGuests = ({ guests }: { guests: readonly NewGuest[] }): JSX.Element | null =>
  guests.length ? (
    <section aria-label="New guests">
      <ul className="till-new">
        {guests.map((one) => (
          <li key={one.receipt}>
            <span>
              <b>New guest · {rupiah(one.minor)}</b>
              <small>
                {dayDate(Number(one.atMs))}, {clockTime(Number(one.atMs))}
              </small>
            </span>
            <span>
              <b>{rupiah(one.cost)}</b>
              <small>{when(one)}</small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  ) : null;

const QUIET = { from: '14:00', to: '17:00' };
function Offer({ engine, offer, again }: { engine: ShopPart; offer: GuestOffer | null; again(): Promise<unknown> }): JSX.Element {
  const isAllDay = !!offer && offer.from === offer.to,
    [hours, pick] = useState<'quiet' | 'all'>(isAllDay ? 'all' : 'quiet'),
    [from, begin] = useState(offer && !isAllDay ? offer.from : QUIET.from),
    [to, end] = useState(offer && !isAllDay ? offer.to : QUIET.to),
    [typed, type] = useState(offer ? rupiah(offer.most).slice(3) : ''),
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
            On, {hoursSay(offer)}. {rupiah(offer.spent)} of {rupiah(offer.most)} used in the last seven days.
          </p>
          <button
            type="button"
            className="press quiet"
            disabled={!!busy}
            onClick={() => void run('stop', () => save({ ...offer, on: false }))}
          >
            {busy === 'stop' ? 'Stopping…' : 'Stop'}
          </button>
        </>
      ) : offer ? (
        <p role="status">Stopped. What you promised to earlier new guests stays.</p>
      ) : null}
      <form
        className="till-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (most && enough && fits && !isSame) void run('save', () => save({ ...next, on: true, most }));
        }}
      >
        <Chips
          label="When"
          of={[
            ['quiet', 'Quiet hours'],
            ['all', 'All day'],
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
              {time('From', from, begin)}
              {time('To', to, end)}
            </div>
            <p>{ZONES[zone]}</p>
          </>
        ) : null}
        <label>
          At most in seven days
          <span className="till-amount">
            <span aria-hidden>Rp</span>
            <input
              aria-label="At most in seven days, in rupiah"
              inputMode="numeric"
              placeholder="0"
              autoComplete="off"
              maxLength={16}
              disabled={!!busy}
              value={typed}
              onChange={(e) => {
                hush();
                type(e.target.value);
              }}
            />
          </span>
        </label>
        {typed && !enough ? <p role="alert">Use whole rupiah, at least {rupiah(LEAST)}.</p> : null}
        {bad ? <p role="alert">{bad}</p> : null}
        <button className={isSame ? 'press quiet' : 'press'} disabled={isSame || !enough || !fits || !!busy}>
          {busy === 'save' ? 'Saving…' : offer?.on ? 'Save changes' : 'Switch on'}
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
    { is, lost, again } = asked;
  return (
    <>
      <header>
        <h2>New guests</h2>
        <p>New guests pay, you give 10% of their first bill: half to them, half to us.</p>
        <p className="rk-note">Taken after seven days. Nothing for regulars or a bill you give back.</p>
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
        <p role="status">{lost === null ? 'Opening…' : 'Can’t read this right now. Keep this page open.'}</p>
      )}
      <button type="button" className="till-back" onClick={back}>
        Back to the till
      </button>
    </>
  );
}
