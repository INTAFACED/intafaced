import { coinName } from '@intafaced/contracts/coin-name';
import type { subAccountAssets } from '../venue-api';
import { displayAmount, formatAmount, parseAmount } from '../../../shared/money';
import { SendReviewSheet } from '../screen/desk/SendReviewSheet';
import { useSendReview } from './use-send-review';
import { useVenueApi } from './VenueKit';
import { venueCopy } from './venue-copy';

export interface SubAccountMove {
  readonly subAccount: string;
  readonly name: string;
  readonly asset: ReturnType<typeof subAccountAssets>[number];
  readonly amount: string;
  readonly direction?: 'into_sub_account' | 'out_of_sub_account';
  readonly venueId?: string;
}
interface MoveFacts {
  readonly move: SubAccountMove;
  readonly left: string;
  readonly asOf: string;
}

export function useSubAccountReview(owner: string, send: (move: SubAccountMove) => Promise<void>) {
  const { t } = venueCopy.useCopy();
  const venue = useVenueApi();
  const factsOf = async (move: SubAccountMove): Promise<MoveFacts | { why: string }> => {
    const out = move.direction === 'out_of_sub_account';
    const read = await venue.balances(owner, undefined, out ? move.subAccount : undefined, move.venueId);
    if (!read.ok) return { why: t('Sub move unread') };
    const free = read.data.value.find((b) => b.asset === move.asset)?.free ?? '0';
    const left = parseAmount(free) - parseAmount(move.amount);
    if (left < 0n)
      return {
        why: t(out ? 'Sub move above its free' : 'Sub move above free', {
          free: displayAmount(free),
          asset: coinName(move.asset),
          name: move.name,
        }),
      };
    return { move, left: formatAmount(left), asOf: read.data.asOf };
  };
  const review = useSendReview<SubAccountMove, MoveFacts>({
    scope: `sub-account-move:${owner}`,
    read: async (move) => {
      const facts = await factsOf(move);
      return 'why' in facts ? { ok: false, why: facts.why } : { ok: true, value: facts };
    },
    check: async (was) => {
      const now = await factsOf(was.move);
      return 'why' in now ? now : now.left === was.left ? 'same' : 'changed';
    },
    send: ({ move }) => send(move),
    noAnswer: t('Sub move unread'),
  });
  const facts = review.shown;
  const out = facts?.move.direction === 'out_of_sub_account';
  const rows = facts
    ? ([
        ['amount', t('Amount'), `${displayAmount(facts.move.amount)} ${coinName(facts.move.asset)}`],
        ['from', t('Sub move from'), out ? facts.move.name : t('Sub move main')],
        ['to', t('Sub move to'), out ? t('Sub move main') : facts.move.name],
        [
          'left',
          out ? t('Sub move left in', { name: facts.move.name }) : t('Sub move left'),
          `${displayAmount(facts.left)} ${coinName(facts.move.asset)}`,
        ],
      ] as const)
    : [];
  return {
    ask: (move: SubAccountMove) => void review.open(move),
    busy: review.stage !== 'idle',
    problem: facts ? null : review.problem,
    sheet: facts ? (
      <SendReviewSheet
        review={review}
        testId="sub-account-review"
        title={t(out ? 'Sub move title out' : 'Sub move title', { asset: coinName(facts.move.asset), name: facts.move.name })}
        confirmLabel={t('Sub move confirm')}
        asOf={facts.asOf}
        signedBy="wallet or engine"
      >
        <dl className="lt-kv">
          {rows.map(([line, label, value]) => (
            <div key={line}>
              <dt>{label}</dt>
              <dd className="lt-num" data-line={line}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </SendReviewSheet>
    ) : null,
  };
}
