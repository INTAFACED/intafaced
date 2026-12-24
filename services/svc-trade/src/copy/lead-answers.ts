import { answerKeys } from '../answer-keys.js';
import type { LeadEligibility, MyLeadAccount, MyLeadApplication } from './lead-applications.js';
import type { PublicPauses } from './platform-pauses.js';
import {
  myLeadApplicationAnswer,
  leadEligibilityAnswer,
  applyToLeadAnswer,
  myLeadAnswer,
  platformPausesAnswer,
} from '@intafaced/contracts/trade-call-schemas';

answerKeys<MyLeadApplication>()(applyToLeadAnswer);

answerKeys<MyLeadApplication | null>()(myLeadApplicationAnswer);

answerKeys<LeadEligibility>()(leadEligibilityAnswer);

answerKeys<MyLeadAccount | null>()(myLeadAnswer);

answerKeys<PublicPauses>()(platformPausesAnswer);
export { myLeadApplicationAnswer, leadEligibilityAnswer, applyToLeadAnswer, myLeadAnswer, platformPausesAnswer };
