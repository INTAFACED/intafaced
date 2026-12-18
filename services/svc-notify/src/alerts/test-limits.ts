import { NO_ALERT_LIMITS, type AlertLimits } from './service.js';

export const TEST_ALERT_LIMITS: AlertLimits = {
  ...NO_ALERT_LIMITS,
  maxActivePrice: 1000,
  repeatFrequencies: [],
  burstWindowMinutes: null,
  burstMaxTriggers: null,
};
