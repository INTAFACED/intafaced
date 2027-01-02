/** Every alert of this person in one place: what it waits for, whether it does, and the buttons to change, pause and remove it. New ones are set here too. */
import { useState } from 'react';
import type { Market, MarketId } from '../../../plug';
import type { Alert } from '../../../plug/markets';
import { alertStateLabel, followsName, isOpen } from '../../../base/alerts';
import type { WatchedScan } from '../../../plug/scans';
import { useWhileOpen } from '../../../base/tell-here';
import { Condition } from '../../alerts/Condition';
import { TellInside } from '../../alerts/later';
import { ofAlert, whenOf } from '../../alerts/draft';
import { base, Buffered, clock, Icon, price, Tool, useFeed, useMarket, usePlug, useShell, val } from '../core';
import { Head } from '../look';
import type { BoxProps } from '../parts';
import { AlertSound, useAlertSound } from './AlertSound';
import { useWatchedScans } from './scan-watch';
import './condition-desk.css';
import './alerts-box.css';

/** Those that can ring first, then what waits for somebody, then what is over. */
const RANK: Readonly<Record<Alert['state'], number>> = {
  blind: 0,
  unsure: 0,
  watching: 1,
  saving: 1,
  leaving: 1,
  stopped: 2,
  paused: 2,
  rang: 3,
  ended: 4,
};

export function AlertsBox({ market, show }: BoxProps) {
  const plug = usePlug(),
    here = useMarket(market),
    { tell } = useShell(),
    [opened, open] = useState<'new' | string | null>(null),
    [sounds, showSound] = useState(false),
    [sound] = useAlertSound(),
    alerts = plug.daily?.alerts;
  if (!alerts) return null;
  return (
    <section className="panel alertsBox">
      <Head name="Alerts">
        <i className="grow" />
        <Tool
          name={sound.on ? 'sound' : 'silent'}
          label={sound.on ? 'Alert sound' : 'Alert sound, off'}
          active={sounds}
          click={() => showSound(!sounds)}
        />
        <Tool
          name={opened === 'new' ? 'close' : 'plus'}
          label={opened === 'new' ? 'Close the form' : 'New alert'}
          click={() => open(opened === 'new' ? null : 'new')}
        />
      </Head>
      {sounds ? <AlertSound /> : null}
      <div className="alertsAll scroll">
        {opened === 'new' && here ? (
          <Condition
            key={here.id}
            plug={plug}
            market={here}
            done={() => open(null)}
            waits={(words) => {
              open(null);
              tell(words, true);
            }}
            close={() => open(null)}
          />
        ) : null}
        <All opened={opened} open={open} show={show} />
      </div>
    </section>
  );
}
function All({ opened, open, show }: { opened: string | null; open: (id: string | null) => void; show: (market: MarketId) => void }) {
  const plug = usePlug(),
    { alerts } = plug.daily!,
    said = useFeed(alerts),
    all = val(said),
    names = val(useFeed(usePlug().markets)),
    onlyOpen = useWhileOpen(plug),
    scans = useWatchedScans(usePlug()) ?? [];
  if (!all) return <Buffered of={said}>{null}</Buffered>;
  if (!all.list.length && !scans.length)
    return opened === 'new' ? null : (
      <div className="pending alertsNone">
        <span>No alerts yet</span>
        <button type="button" onClick={() => open('new')}>
          New alert
        </button>
      </div>
    );
  return (
    <>
      {onlyOpen ? (
        <div className="alertsOpen">
          <span>They ring only while the app is open.</span>
          <TellInside plug={plug} small />
        </div>
      ) : null}
      <ul>
        {[...all.list]
          .sort((a, b) => RANK[a.state] - RANK[b.state])
          .map((a) => (
            <One
              key={a.id}
              a={a}
              m={names?.find((m) => m.id === a.market)}
              opened={opened === a.id}
              open={(yes) => open(yes ? a.id : null)}
              show={() => show(a.market)}
            />
          ))}
        {scans.map((one) => (
          <Scanned key={one.id} one={one} show={show} />
        ))}
      </ul>
    </>
  );
}
function One({
  a,
  m,
  opened,
  open,
  show,
}: {
  a: Alert;
  m: Market | undefined;
  opened: boolean;
  open: (yes: boolean) => void;
  show: () => void;
}) {
  const plug = usePlug(),
    { tell } = useShell(),
    { alerts } = plug.daily!,
    [asks, ask] = useState(false),
    off = a.state === 'paused' || a.state === 'stopped',
    over = a.state === 'rang' || a.state === 'ended',
    name = a.on ? followsName(a.on) : `${a.way === 'up' ? 'rises to' : 'falls to'} ${price(a.price, m)}`,
    does = async (what: Promise<{ refused: string; words: string } | object>): Promise<void> => {
      ask(true);
      const answer = await what.finally(() => ask(false));
      if ('refused' in answer && 'words' in answer) tell(answer.words);
    },
    more = [
      a.on && whenOf(a.on.watch),
      a.again ? 'every time' : null,
      a.note,
      a.rang ? `rang ${clock(a.rang.at)} at ${price(a.rang.price, m)}` : over ? alertStateLabel(a) : null,
    ].filter(Boolean);
  return (
    <li className={a.state === 'watching' ? '' : a.state === 'blind' || a.state === 'unsure' ? 'warn' : 'quiet'}>
      <div className="alertLine">
        <button type="button" className="alertCoin" title={`Show ${base(a.market)}`} onClick={show}>
          {base(a.market)}
        </button>
        <span className="alertSays" title={[name, ...more].join(' · ')}>
          <b>{name}</b>
          <small>{[...more, a.state === 'watching' || over ? null : alertStateLabel(a)].filter(Boolean).join(' · ')}</small>
        </span>
        {m && !isOpen(a) ? (
          <Tool name="edit" size={12} active={opened} label={over ? 'Set it again' : 'Change it'} click={() => open(!opened)} />
        ) : null}
        {!over && !isOpen(a) ? (
          <button
            type="button"
            className="tool"
            disabled={asks}
            aria-label={off ? 'Go on' : 'Pause'}
            title={off ? 'Go on' : 'Pause'}
            onClick={() => void does(alerts.pause(a.id, !off))}
          >
            <Icon name={off ? 'play' : 'pause'} size={12} />
          </button>
        ) : null}
        {a.state === 'leaving' || a.fresh ? null : (
          <Tool name="close" size={12} label="Remove" click={() => void does(alerts.remove(a.id))} />
        )}
      </div>
      {opened && m ? (
        <Condition plug={plug} market={m} first={ofAlert(a)} edits={a} done={() => open(false)} close={() => open(false)} />
      ) : null}
    </li>
  );
}
/** A saved scan that tells of every market that newly matches. Its rules stand in the scanner. */
function Scanned({ one, show }: { one: WatchedScan; show: (market: MarketId) => void }) {
  const alerts = usePlug().scanAlerts,
    { tell } = useShell(),
    [asks, ask] = useState(false),
    { id, name, says, paused, why, rang } = one,
    first = rang?.markets[0],
    more = [
      says,
      why ?? (paused ? 'paused' : null),
      rang &&
        `found ${rang.markets.slice(0, 3).map(base).join(', ')}${rang.markets.length > 3 ? ` +${rang.markets.length - 3}` : ''} ${clock(rang.at)}`,
    ].filter(Boolean),
    does = async (what: Promise<{ words: string; refused: string } | object>): Promise<void> => {
      ask(true);
      const answer = await what.finally(() => ask(false));
      if ('refused' in answer && 'words' in answer) tell(String(answer.words));
    };
  if (!alerts) return null;
  return (
    <li className={paused ? 'quiet' : why ? 'warn' : ''}>
      <div className="alertLine">
        <button
          type="button"
          className="alertCoin"
          disabled={!first}
          title={first ? `Show ${base(first)}` : 'Your scan'}
          onClick={() => first && show(first)}
        >
          Scan
        </button>
        <span className="alertSays" title={[name, ...more].join(' · ')}>
          <b>{name}</b>
          <small>{more.join(' · ')}</small>
        </span>
        <button
          type="button"
          className="tool"
          disabled={asks}
          aria-label={paused ? 'Go on' : 'Pause'}
          title={paused ? 'Go on' : 'Pause'}
          onClick={() => void does(alerts.pause(id, !paused))}
        >
          <Icon name={paused ? 'play' : 'pause'} size={12} />
        </button>
        <Tool name="close" size={12} label="Remove" click={() => void does(alerts.remove(id))} />
      </div>
    </li>
  );
}
