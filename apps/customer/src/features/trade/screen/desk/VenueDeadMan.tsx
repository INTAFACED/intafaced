import { useRef, useState } from 'react';
import { usePreferences } from '../../../../shared/preferences';
import { useVenueRead } from '../../venue/shared-read';
import { draftId, keys, type VenueUp } from '../../venue-api';
import { useVenueApi, VENUE_POLL_MS, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { Button, Field, Radio } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { deadManChoices, otherSeconds } from './dead-man';
import { clockSeconds } from './time';
import { spotVenueCopy } from './venue-copy';
import { SessionStartHere } from '../../venue/VenueSession';
import { useAsk } from './VenueOrderChanges';
import { PracticeMark } from '../../../../shared/PracticeMark';

type T = ReturnType<typeof spotVenueCopy.useCopy>['t'];
type Note = { tone: 'good' | 'bad'; text: string; code?: string } | null;

const NOTE_CLASS = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

export function VenueDeadMan({ status, owner, run }: { status: VenueUp; owner: string | null; run: RunAction }) {
  const { t } = spotVenueCopy.useCopy();
  const { timeZone } = usePreferences();
  const venue = useVenueApi();
  const [ask, signing] = useAsk(run);
  const offered = status.scheduledCancel ?? null;
  const choices = deadManChoices(offered?.timeoutsSec);
  const read = useVenueRead(
    (signal) => (owner && offered ? venue.scheduledCancel(owner, signal) : Promise.resolve(null)),
    `scheduled-cancel:${owner ?? ''}:${offered ? 'on' : 'off'}`,
    VENUE_POLL_MS,
  );
  const record = read.data?.value ?? null;
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<number | 'other' | null>(null);
  const [other, setOther] = useState('');
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [note, setNote] = useState<Note>(null);
  const draft = useRef<string | null>(null);

  const [openedAt] = useState(() => Date.now());
  const fired = record?.lastFired ?? null;
  const firedNote: Note =
    fired && Date.parse(fired.firedAt) > openedAt
      ? { tone: 'good', text: t('Dead man fired', { count: fired.canceled, time: clockSeconds(Date.parse(fired.firedAt), timeZone) }) }
      : null;
  const shown = note ?? firedNote;

  const cancelsAt = record?.cancelsAt ? Date.parse(record.cancelsAt) : null;
  const label = !offered
    ? t('Dead man not offered label')
    : !owner
      ? t('Dead man no wallet label')
      : !read.data && !read.failure
        ? t('Dead man checking')
        : !read.data
          ? t('Dead man unknown')
          : cancelsAt !== null
            ? t('Dead man on', { time: clockSeconds(cancelsAt, timeZone) })
            : t('Dead man off');
  const picked = choice === 'other' ? otherSeconds(other) : (choice ?? choices[0] ?? null);

  async function send(timeoutSec: number) {
    if (!owner || sending.current) return;
    sending.current = true;
    setBusy(true);
    draft.current ??= draftId();
    const answer = await ask({ kind: 'schedule_cancel', timeoutSec, time: null }, { actionKey: keys.scheduleCancel(owner, draft.current) });
    if (answer.kind === 'outcome' || answer.kind === 'refused' || answer.kind === 'rejected') draft.current = null;
    let text = problem(t, answer, choices);
    if (text === null) {
      const now = await venue.scheduledCancel(owner);
      read.reload();
      const at = now.ok ? now.data.value.cancelsAt : null;
      text =
        timeoutSec === 0
          ? t('Dead man disarmed')
          : at
            ? t('Dead man armed', { time: clockSeconds(Date.parse(at), timeZone) })
            : t('Dead man unknown answer');
      setNote({ tone: timeoutSec === 0 || at ? 'good' : 'bad', text });
    } else setNote({ tone: 'bad', text, code: answer.kind === 'refused' ? answer.code : undefined });
    sending.current = false;
    setBusy(false);
  }

  function close() {
    if (sending.current) return;
    setOpen(false);
    setNote(null);
  }

  const armed = cancelsAt !== null;
  return (
    <>
      <Button tone="secondary" size="sm" aria-haspopup="dialog" data-testid="venue-dead-man" onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open && !signing ? (
        <Sheet
          open
          role="alertdialog"
          title={t('Dead man title')}
          mark={<PracticeMark />}
          description={t('Dead man intro', { venue: status.venue.displayName })}
          onClose={close}
          footer={
            <>
              <Button tone="secondary" size="md" disabled={busy} onClick={close}>
                {t('Dead man close')}
              </Button>
              {offered && armed ? (
                <Button busy={busy} tone="secondary" size="md" onClick={() => void send(0)}>
                  {t('Dead man disarm')}
                </Button>
              ) : null}
              {offered && owner && choices.length > 0 ? (
                <Button
                  busy={busy}
                  tone="secondary"
                  size="md"
                  disabled={picked === null || !owner}
                  onClick={() => picked !== null && void send(picked)}
                >
                  {armed ? t('Dead man refresh') : t('Dead man arm')}
                </Button>
              ) : null}
            </>
          }
        >
          {!offered ? (
            <p className="lt-note lt-note-bad" role="status" data-testid="venue-dead-man-not-offered">
              {t('Dead man not offered', { venue: status.venue.displayName })}
            </p>
          ) : !owner ? (
            <p className="lt-note" role="status" data-testid="venue-dead-man-no-wallet">
              {t('Dead man no wallet', { venue: status.venue.displayName })}
            </p>
          ) : choices.length === 0 ? (
            <p className="lt-note lt-note-bad" role="status">
              {t('Dead man not published')}
            </p>
          ) : (
            <fieldset className="lt-field" aria-label={t('Dead man after')}>
              {choices.map((s) => (
                <Radio key={s} name="venue-dead-man" checked={picked === s && choice !== 'other'} onSelect={() => setChoice(s)}>
                  {t('Dead man seconds', { count: s })}
                </Radio>
              ))}
              <Radio name="venue-dead-man" checked={choice === 'other'} onSelect={() => setChoice('other')}>
                {t('Dead man other')}
              </Radio>
              {choice === 'other' ? (
                <Field
                  label={t('Dead man other seconds')}
                  aria-label={t('Dead man other seconds')}
                  inputMode="numeric"
                  value={other}
                  onChange={(event) => setOther(event.target.value)}
                />
              ) : null}
            </fieldset>
          )}
          {offered?.firesPerDay !== undefined ? (
            <p className="lt-note" data-testid="venue-dead-man-fires-per-day">
              {t('Dead man fires per day', { venue: status.venue.displayName, count: offered.firesPerDay })}
            </p>
          ) : null}
          {armed && !shown ? (
            <p className="lt-note" role="status">
              {t('Dead man armed', { time: clockSeconds(cancelsAt, timeZone) })}
            </p>
          ) : null}
          {shown ? (
            <p className={NOTE_CLASS[shown.tone]} role={shown.tone === 'good' ? 'status' : 'alert'}>
              {shown.text}
            </p>
          ) : null}
          <SessionStartHere code={shown?.code} />
        </Sheet>
      ) : null}
    </>
  );
}

function problem(t: T, answer: ActionResult, choices: readonly number[]): string | null {
  switch (answer.kind) {
    case 'outcome':
      return answer.outcome.accepted ? null : t('Dead man refused', { detail: answer.outcome.refusal.detail });
    case 'refused':
      return answer.code === 'trade.cancel_all_after_rejected'
        ? t('Dead man refused timeout', { list: choices.join(', ') })
        : answer.code === 'trade.cancel_all_after_unset'
          ? t('Dead man not published')
          : t('Dead man refused', { detail: answer.message });
    case 'rejected':
      return t('Dead man rejected');
    case 'wallet_failed':
      return t('Dead man refused', { detail: answer.message });
    case 'unknown':
    case 'waiting':
      return t('Dead man unknown answer');
  }
}
