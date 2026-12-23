import { dec, ZERO } from '../../../../data/decimal';
import { useDeviceSetting } from '../../hooks';

const SETTING = 'intafaced.desk.risk-amount.v1';
const FIRST_RISK = '200';

export const isRiskAmount = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 20 && (dec(value) ?? ZERO) > ZERO;

/** What this person last chose to risk on a trade, kept on this device and offered for the next one. */
export const useRiskAmount = () => useDeviceSetting<string>(SETTING, FIRST_RISK, isRiskAmount);
