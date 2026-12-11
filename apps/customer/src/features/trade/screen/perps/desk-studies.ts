import { useCallback, useMemo, useRef, useState } from 'react';
import type { AccountStudies } from '../../../charts';
import type { StudyStore } from '../../../charts';
import { readStudies } from '../../../charts';
import { studiesOf, withStudies, type ChartOwn } from './desk-chart-record';
import { useDeskSettingsRecord } from './desk-settings';

export function useDeskStudies(deviceKey: string, own?: ChartOwn): { account: AccountStudies | undefined; refused: string | null } {
  const { record, change: write } = useDeskSettingsRecord();
  const device = useMemo(() => readStudies(deviceKey), [deviceKey]);
  const value = record.status === 'ready' ? record.value : null;
  const ownId = own?.id ?? null;
  const held = useMemo(() => (value ? studiesOf(value, device, ownId) : null), [value, ownId, device]);
  const [ahead, setAhead] = useState<StudyStore | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const writing = useRef(0);
  const shown = ahead ?? held;
  const latest = useRef(shown);
  latest.current = shown;

  const change = useCallback(
    (update: (now: StudyStore) => StudyStore) => {
      if (!latest.current) return;
      latest.current = update(latest.current);
      setAhead(latest.current);
      writing.current += 1;
      const chart = own?.claim();
      void write((now) => withStudies(now, update(studiesOf(now, device, chart?.id ?? null)), chart)).then((written) => {
        writing.current -= 1;
        if (writing.current === 0) setAhead(null);
        setRefused(written.ok ? null : written.code);
      });
    },
    [write, device, own],
  );
  return { account: held && shown ? { store: shown, change } : undefined, refused };
}
