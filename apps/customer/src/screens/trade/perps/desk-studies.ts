/**
 * The desk charts' indicators, kept with the account: a change shows at once, is written on the record as the account
 * holds it then (so two charts on one desk never undo each other), and goes back when the account refuses it.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { AccountStudies } from '../../charts/studies/StudiesBar';
import { EMPTY_STORE, type StudyStore } from '../../charts/studies/model';
import { readStudies } from '../../charts/templates';
import { studiesOf, withStudies } from './desk-chart-record';
import { useDeskSettingsRecord } from './desk-settings';

/**
 * `deviceKey`: where this device keeps the desk's indicators, carried over until the account keeps some. A desk starts with
 * none: its chart draws the volume itself.
 */
export function useDeskStudies(deviceKey: string): { account: AccountStudies | undefined; refused: string | null } {
  const { record, change: write } = useDeskSettingsRecord();
  const device = useMemo(() => readStudies(deviceKey, EMPTY_STORE), [deviceKey]);
  const value = record.status === 'ready' ? record.value : null;
  const held = useMemo(() => (value ? studiesOf(value, device) : null), [value, device]);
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
      void write((now) => withStudies(now, update(studiesOf(now, device)))).then((written) => {
        writing.current -= 1;
        if (writing.current === 0) setAhead(null);
        setRefused(written.ok ? null : written.code);
      });
    },
    [write, device],
  );
  return { account: held && shown ? { store: shown, change } : undefined, refused };
}
