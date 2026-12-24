import { answerKeys } from '../answer-keys.js';
import type { OptionsCataloguePage } from '../spot/options-catalogue.js';
import type { OptionsPolicySummary } from '../spot/options-policy.js';
import { optionsCatalogueAnswer, optionsPolicyAnswer } from '@intafaced/contracts/trade-call-schemas';

answerKeys<OptionsPolicySummary>()(optionsPolicyAnswer);

answerKeys<OptionsCataloguePage>()(optionsCatalogueAnswer);
