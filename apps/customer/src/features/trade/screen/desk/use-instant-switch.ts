import { useState } from 'react';
import { useCommandValue } from '../../../../shared/command-values';
import { useOneClickPressed } from '../../../../shared/one-click-press';
import type { InstantState, InstantWrite } from './instant';
import { flowCopy } from './order-flow-copy';

export interface InstantControl {
  state: InstantState;
  on: boolean;
  turnOn: (agreedAt: Date) => Promise<InstantWrite>;
  turnOff: () => Promise<InstantWrite>;
}

/** The switch both desks have, and its command in ⌘K: it asks before it goes on, goes off at once, and says when a change wasn't kept. */
export function useInstantSwitch(instant: InstantControl, onPress?: () => void) {
  const { t } = flowCopy.useCopy();
  const [asking, setAsking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const outcome = (written: InstantWrite) =>
    written === 'saved' ? null : written === 'unknown' ? t('Instant unknown') : t('Instant not saved');
  const save = async (write: () => Promise<InstantWrite>) => {
    setSaving(true);
    const written = await write();
    setSaving(false);
    setAsking(false);
    setNote(outcome(written));
  };
  const works = instant.state.status === 'ready' && !saving;
  const press = () => {
    if (!works) return;
    onPress?.();
    setNote(null);
    if (instant.on) void save(instant.turnOff);
    else setAsking(true);
  };
  useCommandValue('oneClick', works ? (instant.on ? 'on' : 'off') : null);
  useOneClickPressed(press);
  return {
    asking,
    saving,
    note,
    press,
    accept: () => void save(() => instant.turnOn(new Date())),
    keepOff: () => {
      if (!saving) setAsking(false);
    },
  };
}
