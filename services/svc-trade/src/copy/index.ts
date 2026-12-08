/**
 * Copy module public surface (D-S-03 / SPEC-SOVEREIGN-ROUTING-AND-COPY Stage).
 * Class M — fee-share moves value via ledger-client only when §8 rates publish.
 */

export {
  CopyService,
  LIST_MY_FOLLOWS_LIMIT_MAX,
  ListMyFollowsLimitUnsetError,
  publishedListMyFollowsLimit,
  TRADE_LIST_MY_FOLLOWS_LIMIT_UNSET,
} from './copy-service.js';
export { MemoryCopyFollowStore, SqlCopyFollowStore } from './follow-store.js';
export { CopyError, COPY_FEE_SHARE_RESIDUAL, COPY_JURISDICTION_RESIDUAL, COPY_LAW_RESIDUAL } from './errors.js';
export {
  generateCopySessionKey,
  hashCopySessionKey,
  requireUnrevokedCopySessionKey,
  COPY_SESSION_KEY_MISSING_RESIDUAL,
  COPY_SESSION_KEY_REVOKED_RESIDUAL,
} from './session-key.js';
export {
  autoMirrorPlaceStatus,
  COPY_AUTO_MIRROR_PLACE_RESIDUAL,
  COPY_AUTO_MIRROR_PLACE_SOCKET,
  COPY_PLACE_DISABLED_RESIDUAL,
  COPY_PAPER_LIVE_RESIDUAL,
  copyMirrorClientOrderId,
  copyLimitPriceFromPlan,
  parseCopyPlaceMirrorFlag,
} from './auto-mirror-place.js';
export {
  parseCopyFeeShareLawJson,
  parseCopyJurisdictionLawJson,
  requirePublishedCopyFeeShareLaw,
  requirePublishedCopyJurisdictionLaw,
  copyLawStatusLine,
  copyLawResidual,
  UNPUBLISHED_COPY_FEE_SHARE_LAW,
  UNPUBLISHED_COPY_JURISDICTION_LAW,
  type CopyFeeShareLaw,
  type CopyJurisdictionLaw,
} from './fee-share-law.js';
export {
  attributeCopyFeeShare,
  canonicalizeCopyFillId,
  planCopyFeeShareSettle,
  postCopyFeeShareSettle,
  refusePnlLinkedCopyFee,
  presentFeeShareAttribution,
} from './fee-share.js';
export { parseCopyEnvelope, assertCopyRegionAllowed, copyRegionClosed, presentCopyFollow } from './follows.js';
export {
  COPY_CONTROL_DISPOSITIONS,
  applyCopyDetach,
  applyCopyPause,
  applyCopyResume,
  applyCopyStop,
  copyNewIntentFenced,
  followRelationshipState,
  presentCopyControlAck,
  requireCopyFollowId,
  requireNewCopyIntentAllowed,
} from './copy-lifecycle.js';
export {
  COPY_FLATTEN_DISPOSITION,
  COPY_FLATTEN_PARTIAL_RESIDUAL,
  COPY_FLATTEN_REFUSED_RESIDUAL,
  applyCopyFlatten,
  flattenFollowerCopyPosition,
  presentCopyFlattenAck,
} from './copy-flatten.js';
export { copyFlattenClientOrderId, createFollowerFlattenPort } from './follower-flatten-port.js';
export { bindCopyFollowerLimits, bindEnvelopeLimits } from './follower-limits.js';
export { planMirror, parseLeaderFillObservation, presentMirrorPlan, refuseCopyLeaderRanking } from './mirror.js';
