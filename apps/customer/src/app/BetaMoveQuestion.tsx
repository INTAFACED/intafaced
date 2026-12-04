import { useCallback, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { TextAreaField } from '@intafaced/ui/lit/templates';
import { useResource } from '../shared/resource';
import { betaMoveQuestionCopy as copy } from './beta-move-question-copy';

/**
 * The beta's closing question: at the end of the tester path, once the tester has closed a trade on the desk, "Would you
 * move your trading here?" with Yes, Not yet or No and an optional why, or Not now to put it away for this visit. Only
 * the beta's build draws it (betaRooms). On the perp desk it is a strip above the panels (`strip`), brought on screen
 * as it first shows (a phone's page may be scrolled down to the trade just closed), so a tester sees it without
 * scrolling and it covers no order control. The answer goes to the beta's public front (tooling/beta/beta-front.mjs
 * ANSWER_PATH), which keeps one answer per tester, the newest; tooling/beta/beta-testers.mjs counts them.
 */
export const ANSWER_PATH = '/__beta/answer';
const MOVE_ANSWERS = ['yes', 'not-yet', 'no'] as const;
export type MoveAnswer = (typeof MOVE_ANSWERS)[number];
const WHY_MAX = 1000;

type Kept = { answer: MoveAnswer; why: string };
type State =
  | { step: 'ask'; answer: MoveAnswer | null; why: string; missing: boolean; failed: boolean }
  | { step: 'sending'; answer: MoveAnswer; why: string }
  | { step: 'done'; kept: Kept };

const isAnswer = (value: unknown): value is MoveAnswer => MOVE_ANSWERS.includes(value as MoveAnswer);

/** The tester's kept answer, read back from the beta's front; null when there is none or it cannot be read. */
async function readKept(signal: AbortSignal): Promise<Kept | null> {
  try {
    const r = await fetch(ANSWER_PATH, { signal, credentials: 'same-origin', cache: 'no-store' });
    const kept = r.ok ? ((await r.json()) as { answer?: unknown; why?: unknown } | null) : null;
    return kept && isAnswer(kept.answer) ? { answer: kept.answer, why: typeof kept.why === 'string' ? kept.why : '' } : null;
  } catch {
    return null;
  }
}

const ASK: State = { step: 'ask', answer: null, why: '', missing: false, failed: false };

/** Put away with Not now: kept for this tab's visit only, so the next visit asks again. */
const AWAY_KEY = 'intafaced.beta-move-question.away';
function putAwayBefore(): boolean {
  try {
    return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(AWAY_KEY) === '1';
  } catch {
    return false;
  }
}

export function BetaMoveQuestion({ strip = false }: { strip?: boolean }) {
  const { t } = copy.useCopy();
  const [away, setAway] = useState(putAwayBefore);
  const bringOnScreen = useCallback(
    (el: HTMLElement | null) => {
      if (strip && el) el.scrollIntoView?.({ block: 'nearest' });
    },
    [strip],
  );
  const earlier = useResource(async (signal) => ({ ok: true as const, data: await readKept(signal) }), 'beta-move-answer');
  const [acted, setState] = useState<State | null>(null);
  const read = earlier.resource.status === 'ready' ? earlier.resource.data : null;
  const state: State = acted ?? (read ? { step: 'done', kept: read } : ASK);
  const words: Record<MoveAnswer, string> = { yes: t('yes'), 'not-yet': t('notYet'), no: t('no') };
  function putAway() {
    setAway(true);
    try {
      sessionStorage.setItem(AWAY_KEY, '1');
    } catch {
      return;
    }
  }
  if (away) return null;
  async function send(answer: MoveAnswer, why: string) {
    setState({ step: 'sending', answer, why });
    try {
      const r = await fetch(ANSWER_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answer, why: why.trim().slice(0, WHY_MAX) }),
      });
      if (!r.ok) throw new Error(String(r.status));
      setState({ step: 'done', kept: { answer, why: why.trim() } });
    } catch {
      setState({ step: 'ask', answer, why, missing: false, failed: true });
    }
  }
  return (
    <section
      ref={bringOnScreen}
      className={strip ? 'lt-panel lt-stack bmq-strip' : 'lt-panel lt-stack'}
      aria-label={t('question')}
      data-testid="beta-move-question"
    >
      <div className="lt-row lt-row-between">
        <h2>{t('question')}</h2>
        <Button type="button" tone="quiet" size="sm" onClick={putAway} data-testid="beta-move-away">
          {t('putAway')}
        </Button>
      </div>
      {state.step === 'ask' && (
        <form
          className="lt-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (!state.answer) return setState({ ...state, missing: true });
            void send(state.answer, state.why);
          }}
        >
          <p className="lt-hint">{t('intro')}</p>
          <div className="lt-actions" role="group" aria-label={t('answers')} data-testid="beta-move-answers">
            {MOVE_ANSWERS.map((answer) => (
              <Button
                key={answer}
                type="button"
                tone={state.answer === answer ? 'primary' : 'secondary'}
                aria-pressed={state.answer === answer}
                data-answer={answer}
                onClick={() => setState({ ...state, answer, missing: false, failed: false })}
              >
                {words[answer]}
              </Button>
            ))}
          </div>
          {state.missing && (
            <p className="lt-refusal" role="alert">
              {t('pickFirst')}
            </p>
          )}
          <TextAreaField
            label={t('whyLabel')}
            name="beta-move-why"
            value={state.why}
            maxLength={WHY_MAX}
            rows={strip ? 1 : 3}
            onChange={(why) => setState({ ...state, why })}
          />
          {state.failed && (
            <p className="lt-refusal" role="alert" data-testid="beta-move-failed">
              {t('failed')}
            </p>
          )}
          <div className="lt-actions">
            <Button type="submit" tone="primary">
              {t('send')}
            </Button>
          </div>
        </form>
      )}
      {state.step === 'sending' && (
        <p className="lt-hint" role="status">
          {t('sending')}
        </p>
      )}
      {state.step === 'done' && (
        <div className="lt-stack" role="status" data-testid="beta-move-done" data-answer={state.kept.answer}>
          <p>{t('stored', { answer: words[state.kept.answer] })}</p>
          <div className="lt-actions">
            <Button
              type="button"
              tone="quiet"
              onClick={() => setState({ step: 'ask', answer: state.kept.answer, why: state.kept.why, missing: false, failed: false })}
            >
              {t('change')}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
