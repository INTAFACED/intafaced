import { useRef, useState } from 'react';
import { BANK_ACTIVITY_NOTE_SET } from '@intafaced/contracts/bank-activity-procedures';
import { Key, KeyedField } from '@intafaced/ui/app';
import { useMounted } from '../../../shared/outside';
import { useSession } from '../../session';
import { activityPageCopy } from './activity-page-copy';
import { moneyCopy } from './copy';
import { refusalCopy } from './deps';
import { NOTE_MAX, noteProblem } from './note-model';

export function ActivityNoteField({ id, note, onSaved }: { id: string; note: string | null; onSaved: (id: string, text: string) => void }) {
  const { t } = activityPageCopy.useCopy();
  const words = moneyCopy.useCopy();
  const { api } = useSession();
  const [text, setText] = useState(note ?? '');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const attempt = useRef<{ text: string; commandId: string } | null>(null);
  const mounted = useMounted(true);
  const problem = noteProblem(text, note ?? undefined);
  const wrong = problem === 'tooLong' ? words.t('Note too long') : problem === 'control' ? words.t('Note one line') : null;

  async function save() {
    const next = text.trim();
    if (busy || problem !== null || !api.canWrite()) return;
    if (attempt.current?.text !== next) attempt.current = { text: next, commandId: `note-${crypto.randomUUID()}` };
    setBusy(true);
    setSaid('');
    const result = await api.call(BANK_ACTIVITY_NOTE_SET, { id, text: next, commandId: attempt.current.commandId });
    if (!mounted.current) return;
    setBusy(false);
    if (!result.ok)
      return setSaid(result.reason === 'uncertain' ? words.t('Note unsure') : refusalCopy(result.code ?? result.reason).title);
    attempt.current = null;
    const kept = result.data.text ?? next;
    setText(kept);
    setSaid(t('Note saved'));
    onSaved(id, kept);
  }

  return (
    <form
      data-testid="money-note-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <KeyedField
        label={t('Your note')}
        value={text}
        maxLength={NOTE_MAX}
        placeholder={t('Add a note')}
        bad={wrong !== null}
        said={wrong ?? said}
        onChange={(next) => {
          setText(next);
          setSaid('');
        }}
        action={
          <Key variant="grey" type="submit" aria-disabled={busy || problem !== null || undefined}>
            {problem === 'unchanged' ? t('Saved') : t('Save')}
          </Key>
        }
      />
    </form>
  );
}
