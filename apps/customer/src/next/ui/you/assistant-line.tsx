import { useContext, useState } from 'react';
import { HouseIs, useKnown, usePlug } from '../columns/kit.tsx';
import { Press } from './bits.tsx';
export function AssistantLine() {
  const { leave } = useContext(HouseIs);
  const inbox = useKnown(usePlug().person?.keys)?.assistant;
  const live = useKnown(inbox?.now);
  const [note, setNote] = useState('');
  if (!live?.enabled || !inbox || !leave) return null;
  const n = live.jobs.filter((j) => j.state === 'open').length;
  async function end() {
    const result = await inbox?.decide({ action: 'stop' });
    setNote(result?.ok ? 'Disconnected. Check active runs in Lab.' : 'No answer. Check Your AI before trying again.');
  }
  return (
    <div className="y-form">
      <div className="y-rows">
        <Press quiet press={() => leave({ room: 'more', part: 'ai' })}>
          Your AI{n ? ' · ' + n + ' connected' : ''} →
        </Press>
        {n ? (
          <Press quiet small press={() => void end()}>
            {n === 1 ? 'Disconnect' : 'Disconnect all'}
          </Press>
        ) : null}
      </div>
      {note ? <p role="status">{note}</p> : null}
    </div>
  );
}
