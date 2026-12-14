import { isExplicitDevOrTest } from '@intafaced/config';
import type { ScreeningGuardDeps } from './guard.js';
import {
  OPENSANCTIONS_API_KEY_ENV,
  OPENSANCTIONS_SCREENER,
  createOpenSanctionsScreener,
  type ScreeningPartyResolver,
} from './opensanctions-screener.js';

export const SCREENING_SCREENER_ENV = 'PAY_SCREENING_SCREENER';
const LOCAL_TEST_SCREENER = 'local-test';

export function openScreeningScreener(input: {
  appEnv: string | undefined;
  setting: string | undefined;
  openSanctionsApiKey?: string | undefined;
  resolveParty?: ScreeningPartyResolver;
  fetchImpl?: typeof fetch;
}): Pick<ScreeningGuardDeps, 'screener' | 'listPosture' | 'providerLabel'> | null {
  const setting = input.setting?.trim() ?? '';
  if (setting === '') return null;
  if (setting === OPENSANCTIONS_SCREENER) {
    if (!input.resolveParty) throw new Error(`pay.screening_screener_refused: ${OPENSANCTIONS_SCREENER} needs a party resolver`);
    if ((input.openSanctionsApiKey?.trim() ?? '') === '') {
      throw new Error(`pay.screening_screener_refused: ${OPENSANCTIONS_API_KEY_ENV} is blank`);
    }
    return {
      screener: createOpenSanctionsScreener({
        apiKey: input.openSanctionsApiKey ?? '',
        resolveParty: input.resolveParty,
        fetchImpl: input.fetchImpl,
      }),
      providerLabel: OPENSANCTIONS_SCREENER,
    };
  }
  if (setting !== LOCAL_TEST_SCREENER) throw new Error(`pay.screening_screener_refused: ${SCREENING_SCREENER_ENV} is not available`);
  if (!isExplicitDevOrTest(input.appEnv)) {
    throw new Error(`pay.screening_screener_refused: ${LOCAL_TEST_SCREENER} is allowed only when APP_ENV is exactly dev or test`);
  }
  return {
    screener: async () => ({ category: 'clear', factors: [{ code: 'local_test_clear' }] }),
    listPosture: 'named',
    providerLabel: LOCAL_TEST_SCREENER,
  };
}
