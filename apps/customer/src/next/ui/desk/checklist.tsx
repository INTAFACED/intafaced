/** The checklist in a window of the desk, and its line in the desk's settings. */
import { useMemo } from 'react';
import { CHECKLIST, checklistOf, readChecklist } from '../../base/checklist';
import { NOT_YET } from '../../base/known';
import { ChecklistEdit } from '../columns/checklist-edit';
import { Card } from './card';
import { useFeed, usePlug, useShell, val } from './core';

export const ChecklistCard = () => (
  <Card title={CHECKLIST}>
    <ChecklistEdit plug={usePlug()} />
  </Card>
);
export function ChecklistSetting() {
  const p = usePlug(),
    { popup } = useShell(),
    { lines, holds } = readChecklist(val(useFeed(useMemo(() => checklistOf(p), [p]) ?? NOT_YET)));
  if (!p.kept || p.mode === 'watching') return null;
  return (
    <div className="facts ticketPreferences">
      <div className="spread">
        <button type="button" className="minor" onClick={() => popup('checklist')}>
          {CHECKLIST}
        </button>
      </div>
      <small>{!lines.length ? 'None yet.' : holds ? 'Orders wait until all are ticked.' : 'It reminds you in the review.'}</small>
    </div>
  );
}
