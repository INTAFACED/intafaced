import { useRef, useState } from 'react';
import { BANK_ACTIVITY_NOTE_SET } from '@intafaced/contracts/bank-activity-procedures';
import { Key, KeyedField } from '@intafaced/ui/app';
import { useMounted } from '../../../shared/outside';
import { useSession } from '../../session';
import { activityPageCopy } from './activity-page-copy';
import { moneyCopy } from './copy';
import { refusalCopy } from './deps';
import { NOTE_MAX, noteProblem } from './note-model';

type Attempt = { text: string; commandId: string; sending: boolean };
type Draft = { original: string | null; text: string; attempt: Attempt | null };
const drafts = new WeakMap<object, Map<string, Draft>>();

type Props = {
  id: string;
  note: string | null;
  onSaved: (id: string, text: string) => void;
  keepDraft?: boolean;
};

export function useActivityScope(entry?: string) {
  const { userId, session, profiles } = useSession();
  return JSON.stringify([userId, session?.subAccountId, profiles.active, entry]);
}

export function ActivityNoteField(props: Props) {
  const record = useActivityScope(props.id);
  return <NoteEditor key={record} record={record} {...props} />;
}

function NoteEditor({ id, note, onSaved, keepDraft = false, record }: Props & { record: string }) {
  const { t } = activityPageCopy.useCopy();
  const words = moneyCopy.useCopy();
  const { api } = useSession();
  const [prior] = useState(() => (keepDraft ? drafts.get(api)?.get(record) : undefined));
  const draft = prior?.original === note ? prior : null;
  const [edit, setEdit] = useState<string | null>(null);
  const text = edit ?? draft?.text ?? note ?? '';
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const attempt = useRef<Attempt | null | undefined>(undefined);
  const active = () => (attempt.current === undefined ? (draft?.attempt ?? null) : attempt.current);
  const mounted = useMounted(true);
  const problem = noteProblem(text, note ?? undefined);
  const wrong = problem === 'tooLong' ? words.t('Note too long') : problem === 'control' ? words.t('Note one line') : null;

  function remember(value: string) {
    if (!keepDraft) return;
    const notes = drafts.get(api) ?? new Map<string, Draft>();
    if (value === (note ?? '') && !active()) notes.delete(record);
    else notes.set(record, { original: note, text: value, attempt: active() });
    drafts.set(api, notes);
  }

  async function save() {
    const next = text.trim();
    const previous = active();
    if (busy || previous?.sending || problem !== null || !api.canWrite()) return;
    attempt.current = previous?.text === next ? previous : { text: next, commandId: `note-${crypto.randomUUID()}`, sending: false };
    attempt.current.sending = true;
    remember(text);
    setBusy(true);
    setSaid('');
    const result = await api.call(BANK_ACTIVITY_NOTE_SET, { id, text: next, commandId: attempt.current.commandId });
    attempt.current.sending = false;
    if (mounted.current) setBusy(false);
    if (!result.ok) {
      if (mounted.current)
        setSaid(
          result.reason === 'uncertain' ? t('Note unconfirmed', { save: t('Save') }) : refusalCopy(result.code ?? result.reason).title,
        );
      return;
    }
    const kept = result.data.text ?? next;
    const pending = keepDraft ? drafts.get(api)?.get(record) : undefined;
    if (pending?.attempt === attempt.current) {
      if (pending.text === text) drafts.get(api)?.delete(record);
      else {
        pending.original = kept;
        pending.attempt = null;
      }
    }
    attempt.current = null;
    onSaved(id, kept);
    if (mounted.current && (!pending || pending.text === text)) {
      setEdit(kept);
      setSaid(t('Note saved'));
    }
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
          remember(next);
          setEdit(next);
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
