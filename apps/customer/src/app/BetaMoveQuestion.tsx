import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { TextAreaField } from '@intafaced/ui/lit/templates';
import { useResource } from '../shared/resource';
import { betaMoveQuestionCopy as copy } from './beta-move-question-copy';

/**
 * The beta's closing question: at the end of the tester path, once the tester has an order, a
 * position or a fill on the desk, "Would you move your trading here?" with Yes, Not yet or No and an optional why. Only
 * the beta's build draws it (betaRooms). The answer goes to the beta's public front (tooling/beta/beta-front.mjs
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

export function BetaMoveQuestion() {
  const { t } = copy.useCopy();
  const earlier = useResource(async (signal) => ({ ok: true as const, data: await readKept(signal) }), 'beta-move-answer');
  const [acted, setState] = useState<State | null>(null);
  const read = earlier.resource.status === 'ready' ? earlier.resource.data : null;
  const state: State = acted ?? (read ? { step: 'done', kept: read } : ASK);
  const words: Record<MoveAnswer, string> = { yes: t('yes'), 'not-yet': t('notYet'), no: t('no') };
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
    <section className="lt-panel lt-stack" aria-label={t('question')} data-testid="beta-move-question">
      <h2>{t('question')}</h2>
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
            rows={3}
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
