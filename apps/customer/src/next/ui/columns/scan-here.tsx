/** The coin was found by a scan somebody watches. The message on their phone leads here, and this is where a phone says that it was enough. */
import { useState, type JSX } from 'react';
import type { MarketId } from '../../plug.ts';
import type { WatchedScan } from '../../plug/scans.ts';
import { Sign, plain, useKnown, usePlug, useSomeRead } from './kit.tsx';
import { timeWords } from './locale.ts';
import './ready-here.css';

/** After a day nobody asks any more why it was told. */
const TOLD_FOR_MS = 86_400_000;
export function ScanHere({ markets }: { markets: readonly MarketId[] }): JSX.Element {
  const here = useSomeRead(usePlug().scanAlerts).filter(
    ({ rang, paused }) => rang && !paused && Date.now() - rang.at < TOLD_FOR_MS && rang.markets.some((one) => markets.includes(one)),
  );
  return (
    <>
      {here.map((one) => (
        <Found key={one.id} one={one} />
      ))}
    </>
  );
}
function Found({ one: { id, name, says, rang } }: { one: WatchedScan }): JSX.Element {
  const plug = usePlug(),
    [busy, setBusy] = useState(false),
    [no, setNo] = useState('');
  const pause = (): void => {
    setBusy(true);
    void plug.scanAlerts!.pause(id, true).then((r) => {
      setBusy(false);
      setNo('refused' in r ? r.words : '');
    });
  };
  return (
    <div className="risk" role="status" data-scan={id}>
      <Sign of="bell" />
      <p>
        <span>
          Your scan “{name}” found it at {timeWords(rang!.at, { hour: '2-digit', minute: '2-digit' })}.{' '}
        </span>
        <span>{says}.</span>
        {no ? <span> {plain(no)}</span> : null}
      </p>
      <nav>
        <button type="button" className="quiet" disabled={busy} onClick={pause}>
          Pause the scan
        </button>
      </nav>
    </div>
  );
}
