import { answerKeys } from '../answer-keys.js';
import type { CheckVenueFollowAnswer, CopyService } from './copy-service.js';
import type { PresentCopyFollow } from './follows.js';
import type { LeaderDirectoryPage } from './leader-listing.js';
import type { LeaderProfile, LeaderTradesPage } from './leader-profile.js';
import {
  copyLeaderTradesAnswer,
  copyFollowAnswer,
  copyCheckVenueFollowAnswer,
  copyGrantSessionKeyAnswer,
  copyCloseCopiedPositionAnswer,
  copySkipLogAnswer,
  copyListMyFollowsAnswer,
  copyListLeadersAnswer,
  copyLeaderProfileAnswer,
  copyFollowPositionsAnswer,
  copyCopiedPositionsAnswer,
} from '@intafaced/contracts/trade-call-schemas';

type Answer<K extends keyof CopyService> = CopyService[K] extends (...args: never[]) => Promise<infer A> ? A : never;

answerKeys<LeaderDirectoryPage>()(copyListLeadersAnswer);

answerKeys<LeaderProfile>()(copyLeaderProfileAnswer);

answerKeys<LeaderTradesPage>()(copyLeaderTradesAnswer);

answerKeys<PresentCopyFollow>()(copyFollowAnswer);
answerKeys<Answer<'startFollow'> | Answer<'startVenueFollow'> | Answer<'amendFollow'> | Answer<'killSessionKey'>>()(copyFollowAnswer);

answerKeys<Answer<'grantSessionKey'>>()(copyGrantSessionKeyAnswer);

answerKeys<CheckVenueFollowAnswer>()(copyCheckVenueFollowAnswer);

answerKeys<Answer<'followPositions'>>()(copyFollowPositionsAnswer);

answerKeys<Answer<'copiedPositions'>>()(copyCopiedPositionsAnswer);

answerKeys<Answer<'closePosition'>>()(copyCloseCopiedPositionAnswer);

answerKeys<Answer<'skipLog'>>()(copySkipLogAnswer);

answerKeys<Answer<'listMyFollows'>>()(copyListMyFollowsAnswer);
export {
  copyLeaderTradesAnswer,
  copyFollowAnswer,
  copyCheckVenueFollowAnswer,
  copyGrantSessionKeyAnswer,
  copyCloseCopiedPositionAnswer,
  copySkipLogAnswer,
};
export { copyListMyFollowsAnswer, copyListLeadersAnswer, copyLeaderProfileAnswer, copyFollowPositionsAnswer, copyCopiedPositionsAnswer };
