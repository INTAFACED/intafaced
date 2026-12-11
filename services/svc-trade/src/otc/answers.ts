import { answerKeys } from '../answer-keys.js';
import type { listOtcMakers } from './maker-directory.js';
import type { OtcDeskService } from './otc-service.js';
import {
  otcMakersAnswer,
  otcAcceptAnswer,
  otcSettleAnswer,
  otcConvertBoundsAnswer,
  firmRfqAnswer,
  otcConvertQuoteAnswer,
  otcDeskStatusAnswer,
  rfqQuoteAnswer,
} from '@intafaced/contracts/trade-call-schemas';

type Answer<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

answerKeys<ReturnType<OtcDeskService['deskStatus']>>()(otcDeskStatusAnswer);

answerKeys<ReturnType<typeof listOtcMakers>>()(otcMakersAnswer);

answerKeys<Answer<OtcDeskService['accept']>>()(otcAcceptAnswer);

answerKeys<Answer<OtcDeskService['settle']>>()(otcSettleAnswer);

answerKeys<ReturnType<OtcDeskService['convertBoundsStatus']>>()(otcConvertBoundsAnswer);

answerKeys<Answer<OtcDeskService['convertQuote']>>()(otcConvertQuoteAnswer);

answerKeys<Answer<OtcDeskService['rfqGet']>>()(firmRfqAnswer);
answerKeys<Answer<OtcDeskService['rfqAccept']>>()(firmRfqAnswer);
answerKeys<Answer<OtcDeskService['rfqExpire']>>()(firmRfqAnswer);

answerKeys<Answer<OtcDeskService['rfqQuote']>>()(rfqQuoteAnswer);
