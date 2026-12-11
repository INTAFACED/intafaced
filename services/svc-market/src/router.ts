import { AuthError, requireMfa } from '@intafaced/auth';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { publicProcedure, router, scopedProcedure } from '@intafaced/contracts/trpc';
import {
  MARKET_APPLY_AS_VENDOR,
  MARKET_ARCHIVE_LISTING,
  MARKET_CANCEL_SUBSCRIPTION,
  MARKET_COMMERCE_PROGRAMME,
  MARKET_CREATE_LISTING,
  MARKET_CREATE_STRATEGY_LISTING,
  MARKET_LIST_APPLICATIONS,
  MARKET_LISTED,
  MARKET_LISTING,
  MARKET_LISTING_CATEGORIES_READ,
  MARKET_LISTINGS,
  MARKET_LISTINGS_BY_CATEGORY,
  MARKET_MINE,
  MARKET_MY_LISTINGS,
  MARKET_MY_PURCHASES,
  MARKET_OPS_SALES,
  MARKET_OPS_TAKEDOWN_LISTING,
  MARKET_OPS_LISTING_REVIEW_DECIDE,
  MARKET_OPS_LISTING_REVIEW_LIST,
  MARKET_PROFILE,
  MARKET_PURCHASE,
  MARKET_REFUND,
  MARKET_REFUND_REQUESTS,
  MARKET_RELEASE_SLOT,
  MARKET_REQUEST_REFUND,
  MARKET_REVIEWS_LIST,
  MARKET_REVIEWS_SUBMIT,
  MARKET_SIGNALS_ARCHIVE,
  MARKET_SIGNALS_CRITERIA,
  MARKET_SIGNALS_EARNINGS,
  MARKET_SIGNALS_LIST,
  MARKET_SIGNALS_MINE,
  MARKET_SIGNALS_PUBLISH,
  MARKET_SLOTS,
  MARKET_SUBMIT_STRATEGY_LISTING,
  MARKET_SUBSCRIPTION_ACCESS,
  MARKET_VET,
  REVIEW_MEAN_ROUNDING,
  marketListingSchema,
  marketPublicVendorSchema,
  marketReviewedListingSchema,
  marketSlotSchema,
  marketStatusEventSchema,
  type MarketListingDetail,
} from '@intafaced/contracts/market-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { marketRefusal } from './refusal.js';
import { DualControlError } from './dual-control.js';
import {
  ActionApprovalConsumeError,
  type ActionApprovalConsumer,
  marketActionPayloadHash,
  readApprovalIds,
  unwiredApprovalConsumer,
} from './action-approval-consume.js';
import { MARKET_OPS_SCOPE, MarketError, type VendorService } from './vendor-service.js';
import type { CommerceService } from './commerce/commerce-service.js';
import { assertMyPurchasesListLimit } from './commerce/commerce-service.js';
import {
  MARKET_PURCHASE_NOT_FOUND,
  MARKET_REFUND_FORBIDDEN,
  MARKET_REFUND_NOT_HELD,
  MARKET_REFUND_WINDOW_UNSET,
  MARKET_REFUND_POLICY_UNSET,
} from './commerce/held-purchase.js';
import type { ReviewsService } from './reviews/reviews-service.js';
import { userCopy } from './user-copy.js';
import { createStrategyListing, submitStrategyListing } from './strategy/strategy-listing.js';
import {
  MARKET_LISTING_NOT_IN_REVIEW,
  MARKET_LISTING_REVIEW_APPROVAL_MISMATCH,
  MARKET_REVIEW_CRITERIA_UNSET,
  type ListingReviewService,
} from './commerce/listing-review.js';
import {
  PRICE_NOT_SET,
  PROVIDER_CRITERIA_NOT_MET,
  PROVIDER_CRITERIA_NOT_SET,
  PROVIDER_RECORD_UNAVAILABLE,
  SIGNAL_KEY_CONFLICT,
  SIGNAL_NOT_FOUND,
  SIGNAL_TIERS,
  type SignalPublisher,
  type TrackRecordSource,
} from './signals/signal-publisher.js';
import type { PerpProposalService } from './perp-proposal-service.js';
import {
  MARKET_L3_UNAVAILABLE,
  MARKET_NOT_NATIVE_EXECUTABLE,
  MARKET_REFERENCE_NOT_BOOK,
  describeMarketDataHonesty,
  presentQuote,
  quotePriceSchema,
  requestBook,
} from './market-data-honesty.js';
import { MARKET_LISTING_PIN_IEEE, MARKET_LISTING_PIN_UNSET, MARKET_LISTING_SET_UNSET, listLiveMarkets } from './live-markets.js';

function mapError(err: unknown): never {
  if (err instanceof DualControlError || err instanceof ActionApprovalConsumeError) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof AuthError) {
    throw new TRPCError({ code: err.code === 'mfa.required' ? 'UNAUTHORIZED' : 'FORBIDDEN', message: err.message, cause: err });
  }
  if (err instanceof MarketError) {
    const message = userCopy(err.code);
    if (err.code === 'market.vendor_not_found') throw new TRPCError({ code: 'NOT_FOUND', message, cause: err });
    if (err.code === 'market.vendor_already_applied') throw new TRPCError({ code: 'CONFLICT', message, cause: err });
    if (err.code === PROVIDER_CRITERIA_NOT_SET || err.code === PRICE_NOT_SET) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
    }
    if (err.code === PROVIDER_CRITERIA_NOT_MET) throw new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    if (err.code === PROVIDER_RECORD_UNAVAILABLE) throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message, cause: err });
    if (err.code === SIGNAL_NOT_FOUND) throw new TRPCError({ code: 'NOT_FOUND', message, cause: err });
    if (err.code === SIGNAL_KEY_CONFLICT) throw new TRPCError({ code: 'CONFLICT', message, cause: err });
    if (err.code === 'market.vet_operator_required' || err.code === 'market.ops_required') {
      throw new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    }
    if (err.code === 'market.earnings_vendor_required' || err.code === 'market.review_not_buyer') {
      throw new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    }
    if (err.code === 'market.stake_required' || err.code === 'market.vendor_not_approved') {
      throw new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    }
    if (err.code === 'market.slots_exhausted') throw new TRPCError({ code: 'CONFLICT', message, cause: err });
    if (err.code === 'market.stake_unavailable' || err.code === 'market.vendor_listing_count_unreadable') {
      throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message, cause: err });
    }
    if (
      err.code === 'market.commission_not_configured' ||
      err.code === 'market.listing_category_unset' ||
      err.code === 'market.subscription_not_built' ||
      err.code === 'market.subscription_recurring_not_built' ||
      err.code === 'market.subscription_period_unset' ||
      err.code === 'market.subscription_past_due' ||
      err.code === 'market.subscription_cancelled' ||
      err.code === 'market.subscription_no_access' ||
      err.code === 'market.period_not_applicable' ||
      err.code === 'market.strategy_profit_share_forbidden' ||
      err.code === 'market.strategy_return_rank_forbidden' ||
      err.code === 'market.listed_vendors_list_limit_unset' ||
      err.code === 'market.public_listings_list_limit_unset' ||
      err.code === 'market.my_listings_list_limit_unset' ||
      err.code === 'market.my_purchases_list_limit_unset' ||
      err.code === 'market.applications_list_limit_unset' ||
      err.code === 'market.history_limit_unset' ||
      err.code === 'market.ops_sales_list_limit_unset' ||
      err.code === 'market.ops_sales_window_unset' ||
      err.code === 'market.ops_sales_window_too_wide' ||
      err.code === 'market.reviews_list_limit_unset' ||
      err.code === 'market.earnings_window_unset' ||
      err.code === 'market.listing_taken_down' ||
      err.code === 'market.takedown_approval_mismatch' ||
      err.code === 'market.review_not_settled' ||
      err.code === MARKET_LISTING_PIN_UNSET ||
      err.code === MARKET_LISTING_PIN_IEEE ||
      err.code === MARKET_LISTING_SET_UNSET ||
      err.code === MARKET_L3_UNAVAILABLE ||
      err.code === MARKET_NOT_NATIVE_EXECUTABLE ||
      err.code === MARKET_REFERENCE_NOT_BOOK ||
      err.code === MARKET_REFUND_WINDOW_UNSET ||
      err.code === MARKET_REFUND_POLICY_UNSET
    ) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
    }
    if (err.code === 'market.listing_slot_missing' || err.code === 'market.slot_required' || err.code === 'market.listing_over_capacity') {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
    }
    if (err.code === MARKET_REFUND_FORBIDDEN) throw new TRPCError({ code: 'FORBIDDEN', message, cause: err });
    if (err.code === MARKET_REFUND_NOT_HELD) throw new TRPCError({ code: 'CONFLICT', message, cause: err });
    // The founders' listing review (MC-market-03): a blank criteria setting or an approval that is not two operators'
    // approval of this decision is a precondition; a listing no longer in review at that round is a conflict.
    if (err.code === MARKET_REVIEW_CRITERIA_UNSET || err.code === MARKET_LISTING_REVIEW_APPROVAL_MISMATCH) {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
    }
    if (err.code === MARKET_LISTING_NOT_IN_REVIEW) throw new TRPCError({ code: 'CONFLICT', message, cause: err });
    if (err.code === 'market.listing_not_found' || err.code === MARKET_PURCHASE_NOT_FOUND) {
      throw new TRPCError({ code: 'NOT_FOUND', message, cause: err });
    }
    if (
      err.code === 'market.purchase_conflict' ||
      err.code === 'market.purchase_receipt_mismatch' ||
      err.code === 'market.purchase_self' ||
      err.code === 'market.listing_not_owned' ||
      err.code === 'market.review_exists' ||
      err.code === 'market.idempotency_conflict'
    ) {
      throw new TRPCError({ code: 'CONFLICT', message, cause: err });
    }
    if (err.code === 'market.insufficient_funds') {
      throw new TRPCError({ code: 'PRECONDITION_FAILED', message, cause: err });
    }
    if (err.code === 'market.listings_sort_unset') {
      throw new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
    }
    throw new TRPCError({ code: 'BAD_REQUEST', message, cause: err });
  }
  throw err;
}

function requireListingReview(review: ListingReviewService | undefined): ListingReviewService {
  if (!review) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'market.listing_review_not_wired' });
  return review;
}

function requireSignals(signals: SignalPublisher | undefined): SignalPublisher {
  if (!signals) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'market.signals_not_wired' });
  return signals;
}

async function listingPerformance(
  trackRecord: TrackRecordSource | null | undefined,
  sellerUserId: () => Promise<string | null>,
): Promise<MarketListingDetail['performance']> {
  if (!trackRecord) return { reported: false };
  const userId = await sellerUserId();
  if (!userId) return { reported: false };
  try {
    const record = await trackRecord.recordOf(userId);
    return { reported: true, basis: 'seller_own_fills', fills: record.fills, firstFillAt: record.firstFillAt };
  } catch {
    return { reported: false };
  }
}

const categorySetOut = z.object({
  listingId: z.string().guid(),
  category: z.string().min(1).max(32),
  actorId: z.string().guid(),
  reason: z.string(),
  businessKey: z.string().min(1).max(128),
  recordedAt: z.string().datetime(),
});

export function createMarketRouter(
  vendors: VendorService,
  commerce?: CommerceService,
  perpProposals?: PerpProposalService,
  approvals: ActionApprovalConsumer = unwiredApprovalConsumer(),
  reviews?: ReviewsService,
  signals?: SignalPublisher,
  trackRecord?: TrackRecordSource | null,
  listingReview?: ListingReviewService,
) {
  return router({
    /**
     * External: Apply to be a vendor. One application per account; status is not an input.
     *
     * Named `applyAsVendor` rather than `apply` because tRPC reserves `apply` as a
     * router key — a bare `apply` compiles and then throws at router construction.
     */
    applyAsVendor: mountRecord(
      MARKET_APPLY_AS_VENDOR,
      async ({ ctx, input }) => {
        try {
          return await vendors.applyAsVendor({ userId: ctx.principal.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    mine: mountRecord(
      MARKET_MINE,
      async ({ ctx }) => {
        return vendors.myVendor(ctx.principal.userId);
      },
      marketRefusal,
    ),

    listApplications: mountRecord(
      MARKET_LIST_APPLICATIONS,
      async ({ input }) => {
        try {
          return await vendors.listApplications({ status: input?.status ?? 'applied', limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    vet: mountRecord(
      MARKET_VET,
      async ({ ctx, input }) => {
        try {
          requireMfa(ctx.principal);
          void input.confirmOperatorId;
          const ids = readApprovalIds(input);
          const consumed = await approvals.consume({
            approvalId: ids.approvalId,
            operationId: ids.operationId,
            payloadHash: marketActionPayloadHash('market.vendor.vet', {
              vendorId: input.vendorId,
              decision: input.decision,
              reason: input.reason,
            }),
            targetService: 'svc-market',
            targetId: 'market.vendor.vet',
            expectedVersion: '1',
          });
          const confirmOperatorId = consumed.approverId ?? consumed.requesterId;
          const result = await vendors.vet({
            vendorId: input.vendorId,
            decision: input.decision,
            reason: input.reason,
            actorId: ctx.principal.userId,
            actorScope: MARKET_OPS_SCOPE,
          });
          return { ...result, confirmOperatorId };
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    ops: router({
      sales: mountRecord(
        MARKET_OPS_SALES,
        async ({ input }) => {
          requireCommerce(commerce);
          try {
            return await commerce.opsSales({
              actorScope: MARKET_OPS_SCOPE,
              from: input?.from,
              to: input?.to,
              vendorId: input?.vendorId,
              limit: input?.limit,
              cursor: input?.cursor,
            });
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),

      takedownListing: mountRecord(
        MARKET_OPS_TAKEDOWN_LISTING,
        async ({ ctx, input }) => {
          requireCommerce(commerce);
          try {
            requireMfa(ctx.principal);
            return await commerce.takedownListing(
              {
                actorId: ctx.principal.userId,
                actorScope: MARKET_OPS_SCOPE,
                listingId: input.listingId,
                reason: input.reason,
                approvalId: input.approvalId,
                operationId: input.operationId,
                clientRequestId: input.clientRequestId,
              },
              approvals,
            );
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),

      listingReview: router({
        list: mountRecord(
          MARKET_OPS_LISTING_REVIEW_LIST,
          async ({ input }) => {
            const review = requireListingReview(listingReview);
            try {
              return await review.queue({ state: input.state, limit: input.limit });
            } catch (err) {
              mapError(err);
            }
          },
          marketRefusal,
        ),
        decide: mountRecord(
          MARKET_OPS_LISTING_REVIEW_DECIDE,
          async ({ ctx, input }) => {
            const review = requireListingReview(listingReview);
            try {
              requireMfa(ctx.principal);
              return await review.decide({
                actorId: ctx.principal.userId,
                listingId: input.listingId,
                round: input.round,
                decision: input.decision,
                reason: input.reason,
                approvalId: input.approvalId,
                operationId: input.operationId,
              });
            } catch (err) {
              mapError(err);
            }
          },
          marketRefusal,
        ),
      }),

      setListingCategory: scopedProcedure(MARKET_OPS_SCOPE)
        .input(
          z.object({
            listingId: z.string().guid(),
            category: z.string().max(64),
            reason: z.string().max(2_000),
            businessKey: z.string().max(128),
          }),
        )
        .output(categorySetOut)
        .mutation(async ({ ctx, input }) => {
          requireCommerce(commerce);
          try {
            requireMfa(ctx.principal);
            return await commerce.setListingCategory({
              actorId: ctx.principal.userId,
              actorScope: MARKET_OPS_SCOPE,
              listingId: input.listingId,
              category: input.category,
              reason: input.reason,
              businessKey: input.businessKey,
            });
          } catch (err) {
            mapError(err);
          }
        }),
    }),

    claimSlot: scopedProcedure('market:write', { module: 'market' })
      .input(z.object({ ref: z.string().min(1).max(200) }))
      .output(z.object({ claimed: z.boolean(), slot: marketSlotSchema }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await vendors.claimSlot({ userId: ctx.principal.userId, ref: input.ref });
        } catch (err) {
          mapError(err);
        }
      }),

    releaseSlot: mountRecord(
      MARKET_RELEASE_SLOT,
      async ({ ctx, input }) => {
        try {
          return await vendors.releaseSlot({ userId: ctx.principal.userId, ref: input.ref });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    proposePerpMarket: scopedProcedure('market:write', { module: 'market' })
      .input(
        z
          .object({
            clientProposalId: z.string().guid(),
            symbol: z.string().max(80),
            settle: z.string().max(128),
            oracleSource: z.string().max(256),
            leverageCap: z.string().max(64),
          })
          .strict(),
      )
      .output(
        z.object({
          id: z.string().guid(),
          proposerId: z.string().guid(),
          symbol: z.string(),
          settle: z.string(),
          oracleSource: z.string(),
          leverageCap: z.string(),
          status: z.enum(['proposed', 'listed_unorderable', 'orderable']),
          orderable: z.boolean(),
          createdAt: z.string().datetime(),
          updatedAt: z.string().datetime(),
        }),
      )
      .mutation(async ({ ctx, input }) => {
        if (!perpProposals) {
          throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'market perpetual proposals are not wired in this process' });
        }
        try {
          return await perpProposals.propose({ ...input, proposerId: ctx.principal.userId });
        } catch (err) {
          mapError(err);
        }
      }),

    slots: mountRecord(
      MARKET_SLOTS,
      async ({ ctx }) => {
        try {
          return await vendors.slotStatus(ctx.principal.userId);
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    profile: mountRecord(
      MARKET_PROFILE,
      async ({ input }) => {
        let profile;
        try {
          profile = await vendors.publicProfile(input.vendorId);
        } catch (err) {
          mapError(err);
        }
        if (!profile) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'No listed vendor with that id.' });
        }
        return profile;
      },
      marketRefusal,
    ),

    listed: mountRecord(
      MARKET_LISTED,
      async ({ input, signal }) => {
        try {
          return await vendors.listedVendors({ limit: input?.limit, signal });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    listedPage: publicProcedure
      .input(z.object({ limit: z.number().int().positive().max(50).optional(), cursor: z.string().guid().optional() }).optional())
      .output(z.object({ vendors: z.array(marketPublicVendorSchema), nextCursor: z.string().guid().nullable() }))
      .query(async ({ input, signal }) => {
        try {
          return await vendors.listedVendorsPage({ limit: input?.limit, cursor: input?.cursor, signal });
        } catch (err) {
          mapError(err);
        }
      }),

    history: scopedProcedure(MARKET_OPS_SCOPE)
      .input(z.object({ vendorId: z.string().guid(), limit: z.number().int().positive().max(200).optional() }))
      .output(z.array(marketStatusEventSchema))
      .query(async ({ input }) => {
        try {
          return await vendors.history(input.vendorId, input.limit);
        } catch (err) {
          mapError(err);
        }
      }),

    commerceProgramme: mountRecord(
      MARKET_COMMERCE_PROGRAMME,
      () => {
        if (!commerce) {
          return { commissionBps: null, commissionConfigured: false, purchaseHold: false, refundWindowSeconds: null, refundPolicy: null };
        }
        return commerce.programme();
      },
      marketRefusal,
    ),

    createListing: mountRecord(
      MARKET_CREATE_LISTING,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.createListing({ userId: ctx.principal.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    createStrategyListing: mountRecord(
      MARKET_CREATE_STRATEGY_LISTING,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await createStrategyListing(commerce, { userId: ctx.principal.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    submitStrategyListing: mountRecord(
      MARKET_SUBMIT_STRATEGY_LISTING,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await submitStrategyListing(commerce, { userId: ctx.principal.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    createNonStrategyListing: scopedProcedure('market:write', { module: 'market' })
      .input(
        z
          .object({
            title: z.string().min(1).max(120),
            description: z.string().min(1).max(4_000),
            assetId: z.string().min(1).max(32),
            price: z.string().max(64).optional(),
            category: z.string().max(64).optional(),
          })
          .strict(),
      )
      .output(marketListingSchema.extend({ category: z.string().min(1).max(32) }))
      .mutation(async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.createNonStrategyListing({ userId: ctx.principal.userId, ...input });
        } catch (err) {
          mapError(err);
        }
      }),

    archiveListing: mountRecord(
      MARKET_ARCHIVE_LISTING,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.archiveListing({ userId: ctx.principal.userId, listingId: input.listingId });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    myListings: mountRecord(
      MARKET_MY_LISTINGS,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.myListings(ctx.principal.userId, { limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    marketData: router({
      policy: publicProcedure.query(() => describeMarketDataHonesty()),
      book: publicProcedure
        .input(
          z.object({
            marketId: z.string().min(1).max(128),
            product: z.enum(['L1', 'L2', 'L3', 'queue', 'executable_l3']),
          }),
        )
        .query(({ input }) => {
          try {
            return requestBook(input);
          } catch (err) {
            mapError(err);
          }
        }),
      quote: publicProcedure
        .input(
          z.object({
            kind: z.enum(['native_executable', 'implied', 'synthetic', 'indicative', 'index', 'mark']),
            price: quotePriceSchema,
            asNativeExecutable: z.boolean().optional(),
            asBidAsk: z.boolean().optional(),
          }),
        )
        .query(({ input }) => {
          try {
            return presentQuote(input);
          } catch (err) {
            mapError(err);
          }
        }),
    }),

    liveMarkets: publicProcedure.query(() => {
      try {
        listLiveMarkets();
      } catch (err) {
        mapError(err);
      }
    }),

    listedAssets: publicProcedure.query(() => {
      try {
        listLiveMarkets();
      } catch (err) {
        mapError(err);
      }
    }),

    listing: mountRecord(
      MARKET_LISTING,
      async ({ input }) => {
        requireCommerce(commerce);
        try {
          const detail = await commerce.publicListing(input.listingId);
          if (!detail) throw new MarketError('market.listing_not_found', 'market.listing_not_found');
          requireReviews(reviews);
          const summary = await reviews.summaryForListing(input.listingId);
          return {
            listing: detail.listing,
            vendor: detail.vendor,
            activeListingCount: detail.activeListingCount,
            reviews: summary,
            terms: {
              offerType: detail.listing.offerType,
              assetId: detail.listing.assetId,
              price: detail.listing.price,
              periodSeconds: detail.listing.periodSeconds,
            },
            performance: await listingPerformance(trackRecord, () => vendors.userIdOf(detail.listing.vendorId)),
          };
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    listings: mountRecord(
      MARKET_LISTINGS,
      async ({ input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.publicListings({ limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    listingsPage: publicProcedure
      .input(
        z
          .object({
            q: z.string().max(120).optional(),
            offerType: z.enum(['one_time', 'subscription']).optional(),
            assetId: z.string().max(32).optional(),
            sort: z.enum(['newest', 'priceAsc', 'priceDesc', 'title']).optional(),
            limit: z.number().int().positive().max(50).optional(),
            cursor: z.string().max(512).optional(),
          })
          .optional(),
      )
      .output(
        z.object({
          items: z.array(marketReviewedListingSchema.extend({ vendorListingCount: z.number().int().nonnegative() })),
          nextCursor: z.string().nullable(),
        }),
      )
      .query(async ({ input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.publicListingsPage({
            q: input?.q,
            offerType: input?.offerType,
            assetId: input?.assetId,
            sort: input?.sort,
            limit: input?.limit,
            cursor: input?.cursor,
          });
        } catch (err) {
          mapError(err);
        }
      }),

    /**
     * Product category enum for one-time listings. Not an owner env list.
     * Strategy listings stay uncategorised for now.
     */
    listingCategories: mountRecord(
      MARKET_LISTING_CATEGORIES_READ,
      () => {
        requireCommerce(commerce);
        try {
          return { categories: [...commerce.listingCategories()] };
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    listingsByCategory: mountRecord(
      MARKET_LISTINGS_BY_CATEGORY,
      async ({ input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.publicListingsByCategory({
            category: input?.category,
            limit: input?.limit,
          });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    subscribe: publicProcedure.input(z.object({ listingId: z.string().guid().optional() }).optional()).mutation(async () => {
      try {
        refuseRecurringSubscribe();
      } catch (err) {
        mapError(err);
      }
    }),

    recurring: publicProcedure.input(z.object({ listingId: z.string().guid().optional() }).optional()).mutation(async () => {
      try {
        refuseRecurringSubscribe();
      } catch (err) {
        mapError(err);
      }
    }),

    purchase: mountRecord(
      MARKET_PURCHASE,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.purchase({
            buyerId: ctx.principal.userId,
            listingId: input.listingId,
            purchaseId: input.purchaseId,
          });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    requestRefund: mountRecord(
      MARKET_REQUEST_REFUND,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.held.requestRefund({ buyerId: ctx.principal.userId, purchaseId: input.purchaseId });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    refund: mountRecord(
      MARKET_REFUND,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.held.refund({ sellerUserId: ctx.principal.userId, purchaseId: input.purchaseId });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    refundRequests: mountRecord(
      MARKET_REFUND_REQUESTS,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.held.refundRequests(ctx.principal.userId, assertMyPurchasesListLimit(input?.limit));
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    myPurchases: mountRecord(
      MARKET_MY_PURCHASES,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.purchasesOf(ctx.principal.userId, { limit: input?.limit });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    myEarnings: scopedProcedure('market:read', { module: 'market' })
      .input(z.object({ from: z.string().max(64).optional(), to: z.string().max(64).optional() }).optional())
      .output(
        z.object({
          from: z.string().datetime(),
          to: z.string().datetime(),
          assets: z.array(
            z.object({
              assetId: z.string(),
              gross: z.string(),
              commission: z.string(),
              net: z.string(),
            }),
          ),
          sales: z.array(
            z.object({
              purchaseId: z.string().guid(),
              listingId: z.string().guid(),
              assetId: z.string(),
              gross: z.string(),
              commission: z.string(),
              net: z.string(),
              ledgerTxId: z.string().guid(),
              settledAt: z.string().datetime(),
            }),
          ),
        }),
      )
      .query(async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.myEarnings({
            userId: ctx.principal.userId,
            from: input?.from,
            to: input?.to,
          });
        } catch (err) {
          mapError(err);
        }
      }),

    signals: router({
      criteria: mountRecord(
        MARKET_SIGNALS_CRITERIA,
        () => {
          const c = requireSignals(signals).criteria();
          return c ? { set: true, minTier: c.minTier, minFills: c.minFills } : { set: false, minTier: null, minFills: null };
        },
        marketRefusal,
      ),
      publish: mountRecord(
        MARKET_SIGNALS_PUBLISH,
        async ({ ctx, input }) => {
          const publisher = requireSignals(signals);
          try {
            const tier = (SIGNAL_TIERS as readonly string[]).includes(ctx.principal.tier) ? ctx.principal.tier : 'none';
            return await publisher.publish({ ...input, userId: ctx.principal.userId, tier: tier as (typeof SIGNAL_TIERS)[number] });
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),
      archive: mountRecord(
        MARKET_SIGNALS_ARCHIVE,
        async ({ ctx, input }) => {
          const publisher = requireSignals(signals);
          try {
            return await publisher.archive({ userId: ctx.principal.userId, signalId: input.signalId });
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),
      mine: mountRecord(
        MARKET_SIGNALS_MINE,
        async ({ ctx, input }) => {
          const publisher = requireSignals(signals);
          try {
            return await publisher.mine(ctx.principal.userId, input.limit);
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),
      list: mountRecord(
        MARKET_SIGNALS_LIST,
        async ({ input }) => {
          const publisher = requireSignals(signals);
          try {
            return await publisher.catalogue(input.limit);
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),
      earnings: mountRecord(
        MARKET_SIGNALS_EARNINGS,
        async ({ ctx, input }) => {
          const publisher = requireSignals(signals);
          try {
            return await publisher.earnings({ userId: ctx.principal.userId, from: input.from, to: input.to });
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),
    }),

    reviews: router({
      submit: mountRecord(
        MARKET_REVIEWS_SUBMIT,
        async ({ ctx, input }) => {
          requireReviews(reviews);
          try {
            return await reviews.submit({ buyerId: ctx.principal.userId, ...input });
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),

      list: mountRecord(
        MARKET_REVIEWS_LIST,
        async ({ input }) => {
          requireReviews(reviews);
          try {
            return await reviews.list({
              listingId: input.listingId,
              limit: input.limit,
              cursor: input.cursor,
            });
          } catch (err) {
            mapError(err);
          }
        },
        marketRefusal,
      ),

      summary: scopedProcedure('market:read', { module: 'market' })
        .input(z.object({ vendorId: z.string().guid() }))
        .output(
          z.object({
            vendorId: z.string().guid(),
            count: z.string(),
            mean: z.string().nullable(),
            meanRounding: z.literal(REVIEW_MEAN_ROUNDING),
          }),
        )
        .query(async ({ input }) => {
          requireReviews(reviews);
          try {
            return await reviews.summary(input.vendorId);
          } catch (err) {
            mapError(err);
          }
        }),
    }),

    cancelSubscription: mountRecord(
      MARKET_CANCEL_SUBSCRIPTION,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.cancelSubscription({ buyerId: ctx.principal.userId, listingId: input.listingId });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),

    subscriptionAccess: mountRecord(
      MARKET_SUBSCRIPTION_ACCESS,
      async ({ ctx, input }) => {
        requireCommerce(commerce);
        try {
          return await commerce.subscriptionAccess({ buyerId: ctx.principal.userId, listingId: input.listingId });
        } catch (err) {
          mapError(err);
        }
      },
      marketRefusal,
    ),
  });
}

function refuseRecurringSubscribe(): never {
  throw new MarketError(
    'Automatic recurring subscribe is not built — buy one period with purchase',
    'market.subscription_recurring_not_built',
  );
}

function requireReviews(reviews: ReviewsService | undefined): asserts reviews is ReviewsService {
  if (!reviews) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'market.reviews is not wired in this process',
    });
  }
}

function requireCommerce(commerce: CommerceService | undefined): asserts commerce is CommerceService {
  if (!commerce) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'market.commerce is not wired in this process',
    });
  }
}

export type MarketRouter = ReturnType<typeof createMarketRouter>;
