import { answerKeys } from '../answer-keys.js';
import type { LeadEligibility, MyLeadAccount, MyLeadApplication, LeadMissionsView } from './lead-applications.js';
import type { LeadEarnings, LeadLevel } from './lead-desk.js';
import type { LeadCopierView, LeadTradesView } from './lead-trading.js';
import type { PublicPauses } from './platform-pauses.js';
import {
  myLeadApplicationAnswer,
  leadEligibilityAnswer,
  applyToLeadAnswer,
  myLeadAnswer,
  leadEarningsAnswer,
  leadLevelAnswer,
  leadMissionsAnswer,
  leadTradesAnswer,
  leadCopiersAnswer,
  platformPausesAnswer,
  refusedAlwaysAnswer,
} from '@intafaced/contracts/trade-call-schemas';

answerKeys<MyLeadApplication>()(applyToLeadAnswer);

answerKeys<MyLeadApplication | null>()(myLeadApplicationAnswer);

answerKeys<LeadEligibility>()(leadEligibilityAnswer);

answerKeys<MyLeadAccount | null>()(myLeadAnswer);

answerKeys<LeadEarnings>()(leadEarningsAnswer);

answerKeys<LeadLevel>()(leadLevelAnswer);

answerKeys<LeadMissionsView>()(leadMissionsAnswer);

answerKeys<LeadTradesView>()(leadTradesAnswer);

answerKeys<LeadCopierView[]>()(leadCopiersAnswer);

answerKeys<never>()(refusedAlwaysAnswer);

answerKeys<PublicPauses>()(platformPausesAnswer);
export {
  myLeadApplicationAnswer,
  leadEligibilityAnswer,
  applyToLeadAnswer,
  myLeadAnswer,
  leadEarningsAnswer,
  leadLevelAnswer,
  leadMissionsAnswer,
  leadTradesAnswer,
  leadCopiersAnswer,
  platformPausesAnswer,
};
