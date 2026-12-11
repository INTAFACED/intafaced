import { useCallback, useRef, useState } from 'react';
import type { CancelAllAfter } from '../../trade-api';
import { usePreferences } from '../../../../shared/preferences';
import { useInterval, useMounted, useTimeout, useWhenSet } from '../../../../shared/outside';
import { deskCopy } from './copy';
import { useDeskApi } from './data';
import { deadManChoices, deadManRefusal, otherSeconds, refreshEveryMs } from './dead-man';
import { Button, Checkbox, Field, Radio } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { refusalCopy } from './deps';
import { clockSeconds } from './time';

const NOTE = { good: 'lt-note lt-note-good', bad: 'lt-note lt-note-bad' } as const;

type Note = { tone: 'good' | 'bad'; text: string };

const SWEEP_CHECK_MS = 2000;
const SWEEP_CHECKS = 15;

type Sweep = { trigger: number | null; tries: number; wait: number | null };
const sweepFor = (trigger: number | null): Sweep => ({
  trigger,
  tries: 0,
  wait: trigger === null ? null : Math.max(0, trigger - Date.now()) + 1500,
});

export function DeadMan({ onChanged: onChangedProp }: { onChanged: () => void }) {
  const onChangedRef = useRef(onChangedProp);
  onChangedRef.current = onChangedProp;
  const onChanged = useCallback(() => onChangedRef.current(), []);
  const { t } = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const api = useDeskApi();
  const [state, setState] = useState<CancelAllAfter | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<number | 'other' | null>(null);
  const [other, setOther] = useState('');
  const [keepAlive, setKeepAlive] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const quietRef = useRef<Promise<unknown> | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  const load = useCallback(async () => {
    const result = await api.cancelAllAfter();
    if (result.ok) {
      setState(result.data);
      setUnreadable(false);
    } else setUnreadable(true);
  }, [api]);
  useWhenSet(api, () => void load());

  const choices = deadManChoices(state?.timeouts);
  const armedTimeout = state?.armed ? state.timeout : 0;
  const picked = choice === 'other' ? otherSeconds(other) : (choice ?? (armedTimeout || choices[0] || null));

  const send = useCallback(
    async (timeout: number, quiet = false): Promise<boolean> => {
      if (quiet) {
        if (busyRef.current || quietRef.current) return false;
        const pending = api.armCancelAllAfter(timeout);
        quietRef.current = pending;
        const answer = await pending;
        quietRef.current = null;
        if (busyRef.current || !answer.ok) return false;
        setState((prev) => ({ ...answer.data, timeouts: answer.data.timeouts ?? prev?.timeouts ?? null }));
        onChanged();
        return true;
      }
      if (busyRef.current) return false;
      busyRef.current = true;
      setBusy(true);
      if (quietRef.current) await quietRef.current.catch(() => undefined);
      const result = await api.armCancelAllAfter(timeout);
      busyRef.current = false;
      setBusy(false);
      if (result.ok) {
        setState((prev) => ({ ...result.data, timeouts: result.data.timeouts ?? prev?.timeouts ?? null }));
        setNote({ tone: 'good', text: timeout === 0 ? t('Dead man disarmed') : t('Dead man armed', { time: at(result.data) }) });
        onChanged();
        return true;
      }
      const kind = deadManRefusal(result.code, timeout, state?.timeouts);
      const text =
        kind === 'timeout'
          ? t('Dead man refused timeout', { list: choices.join(', ') })
          : kind === 'session'
            ? t('Dead man refused session')
            : kind === 'unset'
              ? t('Dead man refused unset')
              : t('Dead man refused other', { reason: result.code ? refusalCopy(result.code).title : result.message });
      setNote({ tone: 'bad', text });
      return false;
    },
    // `at` reads the zone; `choices` and `state` are read for the refusal words only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, onChanged, state?.timeouts, timeZone],
  );

  useInterval(() => void send(armedTimeout, true), keepAlive && armedTimeout > 0 ? refreshEveryMs(armedTimeout) : null);

  const trigger = state?.armed && state.triggerTime ? Date.parse(state.triggerTime) : null;
  const [sweep, setSweep] = useState(() => sweepFor(trigger));
  if (sweep.trigger !== trigger) setSweep(sweepFor(trigger));
  const sweepNow = useRef(sweep);
  sweepNow.current = sweep;
  const mounted = useMounted();
  const check = async (from: Sweep) => {
    const result = await api.cancelAllAfter();
    if (!mounted.current || sweepNow.current !== from) return;
    const tries = from.tries + 1;
    if (result.ok) {
      setState(result.data);
      setUnreadable(false);
      if (!result.data.armed || tries === 1) onChanged();
    }
    setSweep({ trigger: from.trigger, tries, wait: tries < SWEEP_CHECKS && !(result.ok && !result.data.armed) ? SWEEP_CHECK_MS : null });
  };
  useTimeout(() => void check(sweep), sweep.wait, sweep);

  function at(s: CancelAllAfter): string {
    return s.triggerTime ? clockSeconds(Date.parse(s.triggerTime), timeZone) : '';
  }
  const passed = trigger !== null && trigger <= Date.now();
  const label =
    state === null
      ? unreadable
        ? t('Dead man unknown')
        : t('Dead man checking')
      : state.armed
        ? t('Dead man on', { time: at(state) })
        : t('Dead man off');

  function close() {
    if (busyRef.current) return;
    setOpen(false);
    setNote(null);
  }

  return (
    <>
      <Button tone="secondary" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {label}
      </Button>
      {open ? (
        <Sheet
          open
          role="alertdialog"
          title={t('Dead man title')}
          description={t('Dead man intro')}
          onClose={close}
          footer={
            <>
              <Button tone="secondary" size="md" disabled={busy} onClick={close}>
                {t('Dead man close')}
              </Button>
              {state?.armed ? (
                <Button busy={busy} tone="secondary" size="md" onClick={() => void send(0)}>
                  {t('Dead man disarm')}
                </Button>
              ) : null}
              {choices.length > 0 ? (
                <Button
                  busy={busy}
                  tone="primary"

                  size="md"
                  disabled={picked === null}
                  onClick={() => picked !== null && void send(picked)}
                >
                  {state?.armed ? t('Dead man refresh') : t('Dead man arm')}
                </Button>
              ) : null}
            </>
          }
        >
          {state === null ? (
            <p className="lt-note" role={unreadable ? 'alert' : 'status'}>
              {unreadable ? t('Dead man unreadable') : t('Dead man loading')}
            </p>
          ) : choices.length === 0 ? (
            <p data-testid="dk-note--bad" className="lt-note lt-note-bad" role="status">
              {t('Dead man not published')}
            </p>
          ) : (
            <fieldset className="lt-stack-tight lt-tight" aria-label={t('Dead man after')}>
              {choices.map((s) => (
                <Radio key={s} name="dead-man" checked={picked === s && choice !== 'other'} onSelect={() => setChoice(s)}>
                  {t('Dead man seconds', { count: s })}
                </Radio>
              ))}
              <Radio name="dead-man" checked={choice === 'other'} onSelect={() => setChoice('other')}>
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
              <Checkbox checked={keepAlive} onCheckedChange={setKeepAlive}>
                {t('Dead man keep alive')}
              </Checkbox>
            </fieldset>
          )}
          {state?.armed && !note ? (
            <p className="lt-note" role="status">
              {passed ? t('Dead man firing') : t('Dead man armed', { time: at(state) })}
            </p>
          ) : null}
          {note ? (
            <p
              data-testid={note.tone === 'good' ? undefined : 'dk-note--bad'}
              className={NOTE[note.tone]}
              role={note.tone === 'good' ? 'status' : 'alert'}
            >
              {note.text}
            </p>
          ) : null}
        </Sheet>
      ) : null}
    </>
  );
}
