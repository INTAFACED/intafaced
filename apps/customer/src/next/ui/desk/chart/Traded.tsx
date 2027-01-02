/** What a volume profile on the chart says: its three prices, whose volume it is and how fine its candles are. Under its name: which one, and alerts. */
import { useState } from 'react';
import type { Market } from '../../../plug';
import { placeOf } from '../../columns/market-place';
import { Icon, price, Tool, usePlug, useShell } from '../core';
import { plotInk } from '../look/chart';
import { type ChartChoice, Drop, PROFILES, useSlot } from './Chart';
import { CITIES, hoursOf, type Session, WHY_NONE } from './city-sessions';
import { pricesOf } from './profile';
import { fullTime } from './scale';
import type { Setup, Stage } from './stage';

const KINDS = ['screen', 'days', 'sessions'] as const;

export function Traded({
  stage,
  how,
  set,
  m,
}: {
  stage: Stage;
  how: NonNullable<Setup['profile']>;
  set: (p: Partial<ChartChoice>) => void;
  m: Market;
}) {
  const plug = usePlug(),
    { place } = useSlot(stage.reading),
    newest = useSlot(stage.traded.newest),
    why = useSlot(stage.traded.noSession),
    now = plug.replayAt ?? Date.now(),
    session = newest && how === 'sessions' ? stage.traded.sessionAt(place) : null,
    its = newest && (how === 'days' ? stage.traded.at(place) : how === 'sessions' ? (session?.its ?? null) : newest),
    at = its && pricesOf(its),
    said = (of: Session): string => `${of.of.name} ${fullTime(of.day, true, now)}`;
  return (
    <>
      <Drop
        say="Volume profile settings"
        kind="traded"
        face={
          <span>
            {session ? (
              <span style={{ color: plotInk[session.of.of.ink] }}>
                {said(session.of)}
                {session.open && ', open'}
              </span>
            ) : (
              <>Volume profile · {PROFILES[how]}</>
            )}{' '}
            {at && its ? (
              <>
                <span style={{ color: plotInk.pale, marginInline: 7 }}>POC {stage.words(at.poc)}</span>{' '}
                <span style={{ marginInlineEnd: 7 }}>
                  VA {stage.words(at.low)} – {stage.words(at.high)}
                </span>{' '}
                <span>{stage.traded.sourceOf(its)}</span>
              </>
            ) : how === 'days' ? (
              <span>Zoom in to see the days</span>
            ) : (
              how === 'sessions' && why && <span>{WHY_NONE[why]}</span>
            )}
          </span>
        }
      >
        {(close) => (
          <>
            <h4>Volume profile</h4>
            {KINDS.map((one) => (
              <button
                type="button"
                key={one}
                aria-pressed={one === how}
                className={one === how ? 'on' : ''}
                onClick={() => {
                  set({ profile: one });
                  close();
                }}
              >
                {PROFILES[one]}
                {one === how && (
                  <small>
                    <Icon name="check" size={12} />
                  </small>
                )}
              </button>
            ))}
            {how === 'sessions' && (
              <table className="hours">
                <tbody>
                  {CITIES.map((c) => {
                    const { there, here } = hoursOf(c, now);
                    return (
                      <tr key={c.id}>
                        <th scope="row" style={{ color: plotInk[c.ink] }}>
                          {c.name}
                        </th>
                        <td>
                          {there} {c.city}
                        </td>
                        <td>{here && `${here} here`}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
            {at && (
              <Levels
                at={at}
                of={session ? said(session.of) : how === 'days' ? stage.traded.dayAt(place) : null}
                stage={stage}
                m={m}
                close={close}
              />
            )}
            <hr />
            <p className="pad muted">
              Volume on {placeOf(m.id)}. POC is the price with the most of it, and 70% is in the value area. Each candle’s volume is spread
              evenly from its low to its high.
            </p>
            <button type="button" onClick={() => set({ profile: undefined })}>
              Remove
            </button>
          </>
        )}
      </Drop>
      <Tool name="close" size={10} label="Remove the volume profile" click={() => set({ profile: undefined })} />
    </>
  );
}
/** An alert at one of its prices. They stay those of the moment it opened: on its way here the pointer passes other days and sessions of the chart. */
export function Levels({
  stage,
  m,
  close,
  ...now
}: {
  at: ReturnType<typeof pricesOf>;
  of: string | null;
  stage: Stage;
  m: Market;
  close: () => void;
}) {
  const [{ at, of }] = useState(now),
    shell = useShell(),
    alerts = usePlug().daily?.alerts;
  if (!alerts) return null;
  return (
    <>
      <hr />
      {of && <h4>{of}</h4>}
      {(
        [
          ['POC', at.poc],
          ['VAH', at.high],
          ['VAL', at.low],
        ] as const
      ).map(([name, v]) => {
        const p = stage.exact(v),
          no = alerts.look({ market: m.id, price: p }).problem;
        return (
          <button
            type="button"
            key={name}
            disabled={!!no}
            title={no ?? undefined}
            onClick={() => {
              close();
              void alerts.make({ market: m.id, price: p }).then((a) => {
                if ('refused' in a) shell.tell(a.words);
              });
            }}
          >
            <Icon name="clock" size={13} />
            Alert at {name}
            <small>{price(p, m)}</small>
          </button>
        );
      })}
    </>
  );
}
