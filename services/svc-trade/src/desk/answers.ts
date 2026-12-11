import { answerKeys } from '../answer-keys.js';
import type { AlgoPolicySummary } from '../algo/algo-policy.js';
import type { RfqBoard } from '../otc/rfq-board.js';
import type { OptionsCataloguePage } from '../spot/options-catalogue.js';
import type { OptionsPolicySummary } from '../spot/options-policy.js';
import type { TradeService } from '../spot/trade-service.js';
import {
  algoPolicyAnswer,
  algoListAnswer,
  rfqBoardAnswer,
  optionsCatalogueAnswer,
  optionsPolicyAnswer,
} from '@intafaced/contracts/trade-call-schemas';

answerKeys<RfqBoard>()(rfqBoardAnswer);

answerKeys<Awaited<ReturnType<TradeService['algoList']>>>()(algoListAnswer);

answerKeys<AlgoPolicySummary>()(algoPolicyAnswer);

answerKeys<OptionsPolicySummary>()(optionsPolicyAnswer);

answerKeys<OptionsCataloguePage>()(optionsCatalogueAnswer);
