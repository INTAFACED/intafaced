import { useRef, useState, type ReactNode } from 'react';
import { compareDecimal } from '../../../data/decimal';
import { parseAmount } from '../../../shared/money';
import { closeWorstPrice } from '../screen/futures/close-prices';
import { closeAnswered, closeStillAsked, closeUnanswered, quotesOf, readBackCloses, type ClosePlace } from '../screen/futures/closes-asked';
import { closeIdOf, closeIntent, closeLeg, type CloseLeg } from '../screen/futures/flatten-logic';
import { FlattenReviewSheet, type ClosesOn, type FlattenReview } from '../screen/futures/FlattenReviewSheet';
import { draftId, keys, type VenueMarket, type VenuePosition, type VenueUp } from '../venue-api';
import { useSendReview, type ReviewCheck, type ReviewRead } from '../venue/use-send-review';
import { keepsDraft, useDeskSigning, useVenueApi, type ActionResult, type RunAction } from '../venue/VenueKit';
import { OutcomeLine } from '../venue/volt/VoltVenue';
import { positionsCopy } from './positions-copy';
import { deskName } from '../venue/desk-name';

type CloseVenue = ClosesOn['venue'];
export interface HeldRow {
  readonly venue: CloseVenue;
  readonly position: VenuePosition;
}
export type Picked = readonly string[] | 'every position';
type RowNamed = { readonly venue: CloseVenue; readonly position: Pick<VenuePosition, 'symbol' | 'side'> };
export const heldRowId = ({ venue, position }: RowNamed) => `${venue.id}:${closeIdOf(position)}`;

interface CloseManyFacts extends FlattenReview {
  readonly picked: Picked;
  readonly legs: readonly CloseLeg[];
  readonly on: ReadonlyMap<string, ClosesOn>;
  readonly approve: readonly CloseVenue[];
  readonly unread: readonly CloseVenue[];
}
interface Closing extends HeldRow {
  readonly id: string;
  readonly answer: { readonly result: ActionResult; readonly toApproval: boolean } | null;
}

const NO_ANSWER: ActionResult = { kind: 'unknown', clientOrderId: null, nonce: null };
const oldest = (times: readonly string[]) => times.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));

export function useCloseMany({
  owner,
  run,
  deskVenueId,
  venues,
  held,
  marketOf,
  builder,
  closeSlippageBps,
  words,
  testId,
  stays,
  onDone,
}: {
  owner: string;
  run: RunAction;
  deskVenueId: string;
  venues: readonly CloseVenue[];
  held: readonly HeldRow[];
  marketOf: (venueId: string, symbol: string) => VenueMarket | undefined;
  builder: VenueUp['builder'];
  closeSlippageBps: number | null;
  words: {
    readonly title: string;
    readonly lead: string;
    readonly confirm: (count: number) => string;
    readonly back: string;
    readonly none: string;
    readonly approve: (venue: CloseVenue, feeBps: string) => string;
  };
  testId: string;
  /** What the review says about the orders that stay. While they are still read, Enter doesn't confirm. */
  stays?: { readonly says: ReactNode; readonly reading: boolean };
  onDone: () => void;
}) {
  const { t } = positionsCopy.useCopy();
  const venue = useVenueApi();
  const sessionSigns = useDeskSigning()?.live != null;
  const [closing, setClosing] = useState<readonly Closing[]>([]);
  const approvalDrafts = useRef(new Map<string, string>());

  const placeOf = ({ venue: on, position }: HeldRow): ClosePlace => ({
    owner,
    elsewhere: on.id === deskVenueId ? null : on.id,
    id: closeIdOf(position),
  });

  const heldNow = () =>
    Promise.all(
      venues.map(async (on) => {
        const read = await venue.positions(owner, undefined, { venueId: on.id }).catch(() => null);
        const positions = read?.ok ? read.data.value : held.filter((row) => row.venue.id === on.id).map((row) => row.position);
        return {
          on,
          readAt: read?.ok ? read.data.asOf : null,
          rows: positions.filter((position) => parseAmount(position.size) > 0n).map((position): HeldRow => ({ venue: on, position })),
        };
      }),
    );
  const isPicked = (picked: Picked) => (row: HeldRow) => picked === 'every position' || picked.includes(heldRowId(row));

  async function needsApproval(on: CloseVenue): Promise<boolean> {
    if (!builder) return false;
    const read = await venue.builderFeeApproval(owner, undefined, on.id).catch(() => null);
    return !read?.ok || compareDecimal(read.data.value, builder.feeBps) === -1;
  }

  async function listingOf({ venue: on, position }: HeldRow): Promise<VenueMarket | undefined> {
    const known = marketOf(on.id, position.symbol);
    if (known) return known;
    const read = await venue.markets(undefined, on.id).catch(() => null);
    return read?.ok ? read.data.value.find((market) => market.symbol === position.symbol) : undefined;
  }

  async function read(picked: Picked): Promise<ReviewRead<CloseManyFacts>> {
    const [reads] = await Promise.all([heldNow(), readBackCloses(venue, owner)]);
    const rows = reads.flatMap((one) => one.rows).filter(isPicked(picked));
    const unread = reads.filter((one) => one.readAt === null).map((one) => one.on);
    if (rows.length === 0) return { ok: false, why: unread[0] ? t('closeUnread', { venue: unread[0].name }) : words.none };
    const draft = draftId();
    const on = new Map<string, ClosesOn>();
    const legs = await Promise.all(
      rows.map(async (row, i): Promise<CloseLeg> => {
        const { position } = row;
        const market = await listingOf(row);
        on.set(heldRowId(row), { venue: row.venue, market });
        const asked = closeStillAsked(placeOf(row));
        const terms = asked
          ? { ...asked, checking: true }
          : {
              position,
              clientOrderKey: keys.close(owner, position.symbol, `all${i}-${draft}`),
              type: market?.orderTypes?.includes('market') ? ('market' as const) : ('limit' as const),
              worst: closeWorstPrice(position, market?.tickSize ?? '0', closeSlippageBps),
              retryRefused: false,
              checking: false,
            };
        return { ...closeLeg(terms), id: heldRowId(row) };
      }),
    );
    const trading = venues.filter((one) => rows.some((row) => row.venue.id === one.id));
    const [asks, quotes] = await Promise.all([
      Promise.all(trading.map(needsApproval)),
      quotesOf(
        venue,
        owner,
        legs.filter((leg) => on.get(leg.id)!.venue.id === deskVenueId),
      ),
    ]);
    const approve = trading.filter((_, i) => asks[i]);
    const approvesFirst = (id: string) => approve.some((one) => one.id === on.get(id)!.venue.id);
    const times = reads.filter((one) => trading.includes(one.on)).map((one) => one.readAt);
    return {
      ok: true,
      value: {
        ask: { only: null, retry: null },
        draft,
        picked,
        legs,
        on,
        approve,
        unread: unread.filter((one) => !trading.includes(one)),
        quotes: new Map([...quotes].filter(([id, quote]) => 'fees' in quote || !approvesFirst(id))),
        stays: 0,
        readAt: times.every((time) => time !== null) ? oldest(times) : null,
      },
    };
  }

  async function check(was: CloseManyFacts): Promise<ReviewCheck> {
    const reads = (await heldNow()).filter((one) => one.readAt !== null);
    const now = new Map(
      reads
        .flatMap((one) => one.rows)
        .filter(isPicked(was.picked))
        .map((row) => [heldRowId(row), row.position.size]),
    );
    const reviewed = was.legs.filter((leg) => reads.some((one) => one.on.id === was.on.get(leg.id)!.venue.id));
    const same = reviewed.every((leg) => {
      const size = now.get(leg.id);
      return size !== undefined && (leg.checking || parseAmount(size) === parseAmount(leg.position.size));
    });
    return same && reviewed.length === now.size ? 'same' : 'changed';
  }

  async function approvalOn(on: CloseVenue, draft: string): Promise<ActionResult | null> {
    if (!builder) return null;
    const id = approvalDrafts.current.get(on.id) ?? draft;
    const answer = await run(
      { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
      { actionKey: keys.builderApproval(owner, builder.address, builder.feeBps, on.id, id), venueId: on.id },
    ).catch(() => NO_ANSWER);
    if (keepsDraft(answer)) approvalDrafts.current.set(on.id, id);
    else approvalDrafts.current.delete(on.id);
    return answer.kind === 'outcome' && answer.outcome.accepted ? null : answer;
  }

  async function closeOne(leg: CloseLeg, row: HeldRow): Promise<ActionResult> {
    const answer = await run(closeIntent(leg), { whole: true, venueId: row.venue.id }).catch(() => NO_ANSWER);
    if (answer.kind === 'unknown' || answer.kind === 'waiting')
      await closeUnanswered(venue, placeOf(row), leg, answer.kind === 'unknown' ? answer.clientOrderId : null);
    else closeAnswered(placeOf(row));
    return answer;
  }

  async function send({ legs, on, approve, draft }: CloseManyFacts) {
    const rows = legs.map((leg): Closing => ({ id: leg.id, venue: on.get(leg.id)!.venue, position: leg.position, answer: null }));
    setClosing(rows);
    const answered = (ids: readonly string[], result: ActionResult, toApproval: boolean) =>
      setClosing((now) => now.map((row) => (ids.includes(row.id) ? { ...row, answer: { result, toApproval } } : row)));
    const stopped = new Set<string>();
    try {
      for (const one of approve) {
        const refused = await approvalOn(one, draft);
        if (!refused) continue;
        stopped.add(one.id);
        answered(
          rows.filter((row) => row.venue.id === one.id).map((row) => row.id),
          refused,
          true,
        );
      }
      for (const [i, leg] of legs.entries()) {
        const row = rows[i]!;
        if (!stopped.has(row.venue.id)) answered([leg.id], await closeOne(leg, row), false);
      }
    } finally {
      onDone();
    }
  }

  const review = useSendReview<Picked, CloseManyFacts>({ scope: `close-many:${owner}`, read, check, send, noAnswer: t('closeNoAnswer') });
  const { shown } = review;
  return {
    open: (picked: Picked) => {
      setClosing([]);
      void review.open(picked);
    },
    stage: review.stage,
    reviewing: shown !== null,
    answering: closing.length > 0,
    view: (
      <>
        {review.stage === 'reading' && !shown ? (
          <p className="lt-hint" role="status">
            {t('closeReading')}
          </p>
        ) : null}
        {review.problem && !shown ? (
          <p className="lt-refusal" role="alert" data-testid={`${testId}-problem`}>
            {review.problem}
          </p>
        ) : null}
        {shown ? (
          <FlattenReviewSheet
            review={review}
            shown={shown}
            markets={[]}
            sessionSigns={sessionSigns}
            venueName=""
            words={{ title: words.title, confirm: words.confirm(shown.legs.length), back: words.back }}
            closesOn={(leg) => shown.on.get(leg.id)!}
            warned={shown.unread.length > 0 || stays?.reading === true}
          >
            <p className="lt-hint">{words.lead}</p>
            {builder
              ? shown.approve.map((one) => (
                  <p key={one.id} data-approve-venue={one.id}>
                    {words.approve(one, builder.feeBps)}
                  </p>
                ))
              : null}
            {shown.unread.map((one) => (
              <p key={one.id} className="lt-callout lt-callout-warn" data-unread-venue={one.id}>
                {t('closeUnread', { venue: one.name })}
              </p>
            ))}
            {stays?.says}
          </FlattenReviewSheet>
        ) : null}
        {closing.length > 0 ? (
          <ul className="lt-rows" aria-label={t('closeAnswers')} data-testid={`${testId}-answers`}>
            {closing.map(({ id, venue: on, position, answer }) => (
              <li key={id} data-venue={on.id} data-symbol={position.symbol}>
                {t('closeAllRow', {
                  side: t(`side_${position.side}`),
                  size: position.size,
                  symbol: deskName(position.symbol),
                  venue: on.name,
                })}
                {answer ? (
                  <OutcomeLine result={answer.result} owner={owner} venueId={on.id} approval={answer.toApproval ? {} : undefined} />
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}
      </>
    ),
  };
}
