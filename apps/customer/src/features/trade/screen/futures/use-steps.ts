import { useState } from 'react';
import type { VenueFill, VenueMarket, VenueUp } from '../../venue-api';
import { useSendReview } from '../../venue/use-send-review';
import { outcomeText, useVenueApi, useWhenConnected, type RunAction } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { readExitBack } from './exit-read-back';
import { notSentTwice, signExitOnce } from './exit-reviews';
import { stepsCopy } from './steps-copy';
import { checkSteps, readSteps, type Placed, type StepsAsk, type StepsDoor, type StepsPlan } from './steps-plan';
import { nextStep, runSteps, stepsAtStart, type StepsNow } from './steps-run';
import { earlierExit, exitAnswered, exitUnanswered, sameExitTerms } from './unanswered-exits';
import { venueProtectCopy } from './venue-protect-copy';
import { mayPass, refusalOf, useExitSigner, useSignPrepared } from './VenueProtect';

export interface StepsRun {
  readonly plan: StepsPlan;
  readonly now: StepsNow;
  readonly fills: readonly VenueFill[];
}

export function useSteps({
  owner,
  market,
  status,
  run,
  fills,
  onDone,
}: {
  owner: string;
  market: VenueMarket;
  status: Pick<VenueUp, 'closeSlippageBps' | 'cancelsPerAction'>;
  run: RunAction;
  fills: readonly VenueFill[];
  onDone: () => void;
}) {
  const { t } = stepsCopy.useCopy();
  const p = venueProtectCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const venue = useVenueApi();
  const sign = useSignPrepared(owner);
  const connected = useWhenConnected(owner);
  const exitSigner = useExitSigner(owner);
  const [going, setGoing] = useState<StepsRun | null>(null);

  const place: StepsDoor['place'] = async (terms, rests): Promise<Placed> => {
    const earlier = await earlierExit(venue, terms);
    if (earlier?.state === 'rests' && sameExitTerms(earlier.input, terms)) return 'set';
    const once = await notSentTwice(venue, p, terms);
    if ('why' in once) return { refused: once.why, again: true };
    const chosen = rests === 'venue' ? exitSigner() : null;
    if (chosen && 'refusal' in chosen) return { refused: chosen.refusal.message, again: true };
    const request = chosen ? { ...once.request, signer: chosen.signer } : once.request;
    const created = await connected(() => venue.createProtection(request)).catch(() => null);
    if (!created?.ok) {
      if (rests === 'engine' && (created === null || created.reason === 'uncertain')) {
        exitUnanswered(request, null);
        return 'unknown';
      }
      return created === null || created.reason === 'uncertain'
        ? { refused: t('Not prepared'), again: true }
        : { refused: created.message, again: false };
    }
    if (created.data.restsOn !== 'venue') {
      exitAnswered(request);
      return 'set';
    }
    const answer = await signExitOnce(sign, created.data, request);
    const taken = answer.kind === 'outcome' && answer.outcome.accepted;
    if (!taken && answer.kind !== 'unknown')
      return { refused: refusalOf(answer, (one) => outcomeText(v, one))?.message ?? t('No answer'), again: !mayPass(answer) };
    const id = created.data.prepared.venueClientOrderId;
    const back = id === null ? 'unread' : await readExitBack(() => venue.orderByClientId(owner, id));
    if (back !== 'set' && back !== 'gone') return 'unknown';
    exitAnswered(request);
    return back === 'set' ? 'set' : { refused: t('Stop dropped'), again: false };
  };

  const door: StepsDoor = {
    owner,
    venue,
    run,
    market,
    closeSlippageBps: status.closeSlippageBps ?? null,
    cancelsById: (status.cancelsPerAction ?? 0) >= 1,
    t,
    answerWords: (answer) => outcomeText(v, answer),
    breakeven: async (clientOrderId) => {
      const chosen = exitSigner();
      if ('refusal' in chosen) return { ok: false, reason: 'forbidden', message: chosen.refusal.message };
      return connected(() => venue.breakeven({ owner, symbol: market.symbol, clientOrderId, signer: chosen.signer }));
    },
    place,
  };

  const go = async (plan: StepsPlan, from: StepsNow) => {
    const at = going?.fills ?? fills;
    const say = (now: StepsNow) => setGoing({ plan, now, fills: at });
    say({ ...from, working: true });
    await runSteps(door, plan, from, say);
    onDone();
  };
  const review = useSendReview<StepsAsk, StepsPlan>({
    scope: `steps:${owner}:${market.symbol}`,
    read: (ask) => readSteps(door, ask),
    check: (plan) => checkSteps(door, plan),
    send: (plan) => go(plan, stepsAtStart(plan)),
    noAnswer: t('Unread'),
  });

  const finish = () => {
    if (going && !going.now.working) void go(going.plan, going.now);
  };
  const reviewRest = () => {
    if (!going || going.now.working) return;
    const { plan, now } = going;
    const left = plan.ask.steps.filter((step) => step.do !== 'flip' && now[step.do] !== 'done');
    if (nextStep(now) === null || left.length === 0) return;
    setGoing(null);
    void review.open({ ...plan.ask, side: plan.position.side, steps: left });
  };
  return { review, going, finish, reviewRest };
}
