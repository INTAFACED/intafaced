'use client';

import { useCallback, useState } from 'react';
import './desk.css';
import type { MarketListingReviewEntry } from '@intafaced/contracts/market-procedures';
import { formatAsOf, formatWhen } from '@/lib/as-of';
import { ControlDesk, type ControlAction } from '@/components/control-desk';
import { fetchListingReview } from '@/lib/listing-review-ops/browser';
import {
  AUDIT_WORDS,
  REVIEW_PAGE,
  REVIEW_STATES,
  STATE_EMPTY,
  STATE_TITLES,
  STATE_WORDS,
  periodWords,
  type ListingReviewView,
  type ReviewState,
} from '@/lib/listing-review-ops/model';
import type { ListingReviewDecision } from '@/lib/desk/approval-packet';

/**
 * THE FOUNDERS' LISTING REVIEW (MC-market-03, J-more-catalogue-04), on the market desk.
 *
 * Listings sellers submitted for review, oldest first, each with its seller, its terms and its audit, beside the owner's
 * review criteria. A founder asks to approve or reject one with a reason; a different founder approves the request at
 * identity; the founder who asked runs it, and svc-market decides it once. An approved listing goes on sale and can be
 * taken down the same way. With the criteria blank, the queue waits: no decision is offered and svc-market refuses one.
 */

const TWO_PEOPLE =
  'Two different founders must agree: you ask, another founder approves the request packet from their own console, and you run it. svc-market needs market:ops on your session and a verified second factor, and refuses in words if either is missing.';

const DECISION_COPY: Record<ListingReviewDecision, { label: string; consequence: string; danger: boolean }> = {
  approved: {
    label: 'Approve',
    consequence: 'The listing goes on sale in the public list, and the decision is kept in its audit.',
    danger: false,
  },
  rejected: {
    label: 'Reject',
    consequence: 'The listing stays off the public list, its seller reads your reason, and its slot is given back.',
    danger: true,
  },
};

export function ListingReviewDesk({ initial, userId }: { initial: ListingReviewView | null; userId: string }) {
  const [view, setView] = useState(initial);
  const [stale, setStale] = useState(false);
  // A step that ran keeps its reply on its card; the lists are read again only when the founder refreshes, so a decided
  // listing does not move to another list and take svc-market's answer with it.
  const [changed, setChanged] = useState(false);
  const markChanged = useCallback(() => setChanged(true), []);
  const reload = useCallback(async () => {
    const next = await fetchListingReview();
    // A failed refresh keeps the last good read on screen with its own time.
    if (next) setView(next);
    setStale(next === null);
    if (next) setChanged(false);
  }, []);

  const criteria = view?.criteria;
  const waiting = criteria?.kind === 'ok' && criteria.data === null;
  const blocked =
    criteria?.kind !== 'ok'
      ? 'svc-market did not answer with its review criteria, so no decision is offered.'
      : criteria.data === null
        ? 'The owner has not set the listing review criteria, so no listing can be decided: the queue waits.'
        : null;

  return (
    <section className="dk" data-testid="listing-review-desk" aria-labelledby="h-listing-review">
      <div className="adm-pagehead">
        <div>
          <h2 id="h-listing-review">Market desk: listing review</h2>
          <p>Listings sellers submitted, decided by two founders. svc-market holds every listing and decision.</p>
        </div>
      </div>
      <div className="dk-row">
        <button type="button" className="adm-btn" onClick={() => void reload()}>
          Refresh the listing review
        </button>
        <span className="dk-asof">{view ? `Read ${formatAsOf(view.asOf)}` : 'No read yet'}</span>
      </div>
      {changed && (
        <p className="dk-why" role="status" data-testid="listing-review-changed">
          A step ran on this desk. Its answer stays on its card; refresh the listing review to read what svc-market holds now.
        </p>
      )}
      {stale && view && (
        <p className="dk-why" role="alert">
          The last refresh did not reach the console&rsquo;s server, so this is the earlier read, from {formatAsOf(view.asOf)}.
        </p>
      )}
      {!view && <p className="dk-why">The console could not reach its own server for this desk. Nothing is shown rather than a guess.</p>}

      {criteria && (
        <div className="dk-stack" data-testid="listing-review-criteria" data-set={criteria.kind === 'ok' && criteria.data !== null}>
          <h3>Review criteria</h3>
          {criteria.kind === 'failed' ? (
            <div className="adm-callout" data-tone="danger" role="status" data-code={criteria.code ?? ''}>
              <strong>Could not read the review criteria</strong>
              <p>{criteria.message}</p>
              {criteria.code && <p className="dk-muted">Code: {criteria.code}</p>}
            </div>
          ) : criteria.data === null ? (
            <div className="adm-callout" data-tone="warn" role="status" data-testid="listing-review-waiting">
              <strong>The queue is waiting: the review criteria are not set</strong>
              <p>
                The owner has not published the listing review criteria, so svc-market approves and rejects nothing
                (market.review_criteria_unset). Submitted listings stay waiting and off the public list until the criteria are set.
              </p>
            </div>
          ) : (
            <ol className="dk-stack" data-testid="listing-review-criteria-list">
              {criteria.data.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ol>
          )}
        </div>
      )}

      {view &&
        REVIEW_STATES.map((state) => (
          <StateList key={state} state={state} view={view} userId={userId} blocked={blocked} waiting={waiting} onChanged={markChanged} />
        ))}
    </section>
  );
}

function StateList(props: {
  state: ReviewState;
  view: ListingReviewView;
  userId: string;
  blocked: string | null;
  waiting: boolean;
  onChanged: () => void;
}) {
  const { state, view } = props;
  const part = view.queues[state];
  return (
    <section className="dk-stack" data-testid={`listing-review-${state}`} aria-labelledby={`h-listing-review-${state}`}>
      <h3 id={`h-listing-review-${state}`}>{STATE_TITLES[state]}</h3>
      {part.kind === 'failed' ? (
        <div className="adm-callout" data-tone="danger" role="status" data-code={part.code ?? ''}>
          <strong>Could not read this list</strong>
          <p>{part.message}</p>
          {part.code && <p className="dk-muted">Code: {part.code}</p>}
        </div>
      ) : part.data.length === 0 ? (
        <p className="dk-muted">{STATE_EMPTY[state]}</p>
      ) : (
        <>
          <p className="dk-muted">
            Oldest submission first, up to {REVIEW_PAGE}.{part.data.length >= REVIEW_PAGE ? ' This list is full, so more may exist.' : ''}
          </p>
          {part.data.map((entry) => (
            <Entry key={entry.listingId} entry={entry} {...props} />
          ))}
        </>
      )}
    </section>
  );
}

function Entry({
  entry,
  state,
  userId,
  blocked,
  waiting,
  onChanged,
}: {
  entry: MarketListingReviewEntry;
  state: ReviewState;
  userId: string;
  blocked: string | null;
  waiting: boolean;
  onChanged: () => void;
}) {
  return (
    <article className="dk-stack" data-testid="listing-review-entry" data-listing={entry.listingId} data-state={state}>
      <h4>{entry.title}</h4>
      <dl className="dk-kv" data-testid="listing-review-facts">
        <dt>State</dt>
        <dd data-testid="listing-review-state">{STATE_WORDS[state]}</dd>
        <dt>Seller</dt>
        <dd data-testid="listing-review-seller">{entry.seller.displayName}</dd>
        <dt>Seller account</dt>
        <dd className="dk-packet">{entry.seller.userId}</dd>
        <dt>Vendor id</dt>
        <dd className="dk-packet">{entry.seller.vendorId}</dd>
        <dt>Price</dt>
        <dd data-testid="listing-review-price">
          {entry.price} {entry.assetId}
        </dd>
        <dt>Access</dt>
        <dd data-testid="listing-review-period">{periodWords(entry.periodSeconds)}</dd>
        <dt>Submitted</dt>
        <dd>{formatWhen(entry.submittedAt)}</dd>
        <dt>Review round</dt>
        <dd>{entry.round}</dd>
        <dt>Listing id</dt>
        <dd className="dk-packet">{entry.listingId}</dd>
      </dl>
      <p>{entry.description}</p>
      <div className="dk-stack">
        <h5>Audit</h5>
        {entry.audit.length === 0 ? (
          <p className="dk-muted">No decision yet.</p>
        ) : (
          <ol className="dk-stack" data-testid="listing-review-audit">
            {entry.audit.map((row) => (
              <li key={`${row.action}:${row.at}`} data-action={row.action} data-actor={row.actorId}>
                <strong>{AUDIT_WORDS[row.action]}</strong> {formatWhen(row.at)} by <span className="dk-packet">{row.actorId}</span>
                {row.approverId ? (
                  <>
                    , approved at identity by <span className="dk-packet">{row.approverId}</span>
                  </>
                ) : null}
                {row.round !== null ? ` (round ${row.round})` : ''}. Reason: {row.reason}
              </li>
            ))}
          </ol>
        )}
      </div>
      {state === 'in_review' && <ReviewDecision entry={entry} userId={userId} blocked={blocked} waiting={waiting} onChanged={onChanged} />}
      {state === 'approved' && entry.status === 'active' && <Takedown entry={entry} userId={userId} onChanged={onChanged} />}
    </article>
  );
}

function ReviewDecision({
  entry,
  userId,
  blocked,
  waiting,
  onChanged,
}: {
  entry: MarketListingReviewEntry;
  userId: string;
  blocked: string | null;
  waiting: boolean;
  onChanged: () => void;
}) {
  // Each decision is its own two-founder desk, so a founder asks for exactly the one they mean and nothing toggles.
  return (
    <div className="dk-stack" data-testid="listing-review-actions" data-waiting={waiting}>
      {(Object.keys(DECISION_COPY) as ListingReviewDecision[]).map((decision) => {
        const copy = DECISION_COPY[decision];
        const action: ControlAction = {
          heading: `${copy.label} this listing`,
          submitLabel: `Ask a second founder to approve: ${copy.label.toLowerCase()} this listing`,
          needsReason: true,
          reasonLabel: 'Why (kept in the listing’s audit and, for a rejection, shown to its seller; 12 to 500 characters)',
          build: (reason) => ({ kind: 'market.listing.review', listingId: entry.listingId, round: entry.round, decision, reason }),
          danger: copy.danger,
        };
        return (
          <div key={decision} className="dk-stack" data-testid={`listing-review-${decision === 'approved' ? 'approve' : 'reject'}`}>
            <ControlDesk
              key={`${entry.listingId}:${entry.round}:${decision}`}
              endpoint="/api/more-ops"
              userId={userId}
              blockedReason={blocked}
              action={action}
              consequence={`${copy.consequence} ${TWO_PEOPLE}`}
              blockedButtonLabel="Decision unavailable"
              onChanged={onChanged}
            />
          </div>
        );
      })}
    </div>
  );
}

function Takedown({ entry, userId, onChanged }: { entry: MarketListingReviewEntry; userId: string; onChanged: () => void }) {
  const action: ControlAction = {
    heading: 'Take down this listing',
    submitLabel: 'Ask a second founder to approve the takedown',
    needsReason: true,
    reasonLabel: 'Why (kept in the listing’s audit and shown to its seller; 12 to 500 characters)',
    build: (reason) => ({ kind: 'market.listing.takedown', listingId: entry.listingId, reason }),
    danger: true,
  };
  return (
    <div className="dk-stack" data-testid="listing-review-takedown">
      <ControlDesk
        key={entry.listingId}
        endpoint="/api/more-ops"
        userId={userId}
        blockedReason={null}
        action={action}
        consequence={`The listing leaves the public list for good and its reason shows in the audit. Purchases already settled keep their access, and nothing is refunded. ${TWO_PEOPLE}`}
        blockedButtonLabel="Takedown unavailable"
        onChanged={onChanged}
      />
    </div>
  );
}
