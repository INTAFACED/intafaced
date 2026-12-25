/**
 * Shared review-and-send engine for service-watched rules (coin stops and auto top-ups):
 * fresh review with a 30s lifetime, WeakMap single-send deduplication, per-market WebLock,
 * wallet/expiry re-checks, and idempotent retry across lost answers.
 */
import { compare, dec, ZERO } from '../../../data/decimal';
import { inMarket, type Acting } from '../../../features/trade/plain';
import type { ApiResult } from '../../../shared/api';
import type { Draft, Outcome, Preview, Problem, Refused, Reviewed, Underway } from '../../plug';
import { noAnswer, staleReview, type Refusal } from '../orders/words';
import { refusal } from './coin-figures';

const REVIEW_MS = 30_000;
const TRIES = 4;

export const NOTHING: Preview = {
  problems: [],
  size: null,
  value: null,
  margin: null,
  price: null,
  slippage: null,
  worst: null,
  fee: null,
  liquidation: { before: null, after: null },
  ifStop: null,
  ifTarget: null,
  before: { equity: null, free: null, marginUsed: null },
  after: { equity: null, free: null, marginUsed: null },
};

type GlanceWhy = { readonly why: string; readonly reading?: true };
const isWhy = <T extends object>(one: T | GlanceWhy): one is GlanceWhy => 'why' in one;
export const isRefusal = <T extends object>(one: T | Refusal): one is Refusal => 'refused' in one;
export const refused = (why: Refusal): Outcome => ({ result: 'refused', code: why.refused, words: why.words });
export const sameAmount = (a: string | null, b: string): boolean => compare(dec(a) ?? ZERO, dec(b) ?? ZERO) === 0;

const WALLET_FIRST = refusal('next.no_wallet', 'Connect the wallet you trade with first.');
const FAILED = refusal('next.failed', 'That went wrong before anything was sent.');

type AnsweredFn = <T>(ask: () => Promise<ApiResult<T>>) => Promise<ApiResult<T>>;
type UncertainFn = <T>(ask: () => Promise<ApiResult<T>>) => Promise<{ readonly last: ApiResult<T>; readonly doubt: boolean }>;

export function createRuleEngine<
  D extends Draft & { readonly market: string },
  Now extends object,
  J extends { readonly problems: readonly Problem[]; readonly preview: Preview; readonly words: string },
>(spec: {
  readonly deps: {
    readonly acting: () => Acting;
    readonly glance: (market: string) => Now | GlanceWhy;
    readonly fresh: (owner: string, market: string) => Promise<Now | Refusal>;
    readonly moved?: () => void;
    readonly locks?: Pick<LockManager, 'request'>;
    readonly pause?: () => Promise<void>;
  };
  readonly isMine: (draft: Draft) => draft is D;
  readonly judge: (draft: D, now: Now) => J;
  readonly glanceField: Problem['field'];
  readonly notMine: Refusal;
  readonly rejectCode: string;
  readonly idTag: string;
  readonly busyWords: (draft: D) => string;
  readonly unheard: (draft: D) => Outcome;
  readonly sendOnce: (ctx: {
    readonly draft: D;
    readonly owner: string;
    readonly judged: J;
    readonly write: (run: () => Promise<Outcome>) => Promise<Outcome>;
    readonly answered: AnsweredFn;
    readonly askUncertain: UncertainFn;
  }) => Promise<Outcome>;
}) {
  const { deps, isMine, judge } = spec;
  const { acting, moved } = deps;
  const locks = deps.locks ?? navigator.locks;
  const pause = deps.pause ?? (() => new Promise<void>((go) => setTimeout(go, 900)));
  const made = new WeakMap<Reviewed, { readonly owner: string; readonly draft: D; readonly judged: J; sending?: Promise<Outcome> }>();
  let names = 0;

  const answered: AnsweredFn = async (ask) => {
    let last = await ask();
    for (let tries = 1; tries < TRIES && noAnswer(last); tries += 1) {
      await pause();
      last = await ask();
    }
    return last;
  };
  const askUncertain: UncertainFn = async (ask) => {
    let doubt = false;
    const last = await answered(async () => {
      const now = await ask();
      doubt ||= !now.ok && now.reason === 'uncertain';
      return now;
    });
    return { last, doubt };
  };
  function preview(draft: Draft): Preview {
    if (!isMine(draft)) return NOTHING;
    const now = deps.glance(draft.market);
    if (isWhy(now))
      return {
        ...NOTHING,
        problems: [{ field: spec.glanceField, words: now.why, weight: 'stops', ...(now.reading ? { reading: true } : {}) }],
      };
    return judge(draft, now).preview;
  }
  async function reviewNow(asked: Draft): Promise<Reviewed | Refused> {
    const draft = structuredClone(asked);
    if (!isMine(draft)) return spec.notMine;
    const { owner } = acting();
    if (!owner) return WALLET_FIRST;
    const now = await deps.fresh(owner, draft.market);
    if (isRefusal(now)) return now;
    const judged = judge(draft, now);
    const first = judged.problems.find((one) => one.weight === 'stops');
    if (first) return { ...refusal(spec.rejectCode, first.words), ...(first.next ? { next: first.next } : {}) };
    if (acting().owner !== owner) return refusal('next.other_wallet', 'Another wallet is connected now. Review it again.');
    const reviewed = Object.freeze({
      id: `${draft.market}-${spec.idTag}-${Date.now().toString(36)}-${(names += 1)}`,
      draft: Object.freeze<Draft>(draft),
      preview: judged.preview,
      words: judged.words,
      until: Date.now() + REVIEW_MS,
    }) as Reviewed;
    made.set(reviewed, { owner, draft, judged });
    return reviewed;
  }
  function send(reviewed: Reviewed, underway?: Underway): Promise<Outcome> {
    const mine = made.get(reviewed);
    if (!mine) return Promise.resolve(refused(refusal('next.not_reviewed', 'Review this first. Nothing was sent.')));
    if (!mine.sending) {
      const { draft } = mine;
      let left = false;
      const changed = () => staleReview(reviewed.until, mine.owner, acting().owner, underway?.stop);
      const write = async (run: () => Promise<Outcome>): Promise<Outcome> => {
        const after = changed();
        if (after) return refused(after);
        left = true;
        underway?.left();
        return run();
      };
      const sendOnce = async (): Promise<Outcome> =>
        inMarket({ locks, owner: mine.owner, market: draft.market, alone: true }, async (free): Promise<Outcome> => {
          if (!free) return refused(refusal('next.busy', spec.busyWords(draft)));
          const before = changed();
          if (before) return refused(before);
          const result = await spec.sendOnce({ draft, owner: mine.owner, judged: mine.judged, write, answered, askUncertain });
          // Escape also wins when the final read itself reported a changed order.
          const stale = !left && changed();
          return stale ? refused(stale) : result;
        });
      mine.sending = sendOnce()
        .catch((): Outcome => (left ? spec.unheard(draft) : refused(FAILED)))
        .finally(() => moved?.());
    }
    return mine.sending;
  }
  return {
    isMine,
    preview,
    made: (reviewed: Reviewed): boolean => made.has(reviewed),
    review: (draft: Draft): Promise<Reviewed | Refused> =>
      reviewNow(draft).catch(() => refusal('next.failed', 'That went wrong. Nothing was sent.')),
    send,
  };
}
