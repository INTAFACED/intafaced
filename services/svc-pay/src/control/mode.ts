import { isExplicitDevOrTest } from '@intafaced/config';

export type MerchantControlsMode = 'off' | 'required';

export class MerchantControlsModeError extends Error {
  constructor(raw: string) {
    super(`PAY_MERCHANT_CONTROLS must be "off" or "required", got ${JSON.stringify(raw)}`);
    this.name = 'MerchantControlsModeError';
  }
}

function parseMerchantControlsMode(raw: string | undefined | null): MerchantControlsMode {
  if (raw === undefined || raw === null) return 'off';
  if (raw === 'off' || raw === 'required') return raw;
  throw new MerchantControlsModeError(raw);
}

export type MerchantControlsBootCode = 'pay.merchant_controls_unset' | 'pay.merchant_controls_off_refused';

export class MerchantControlsBootError extends Error {
  constructor(
    readonly code: MerchantControlsBootCode,
    appEnv: string | undefined | null,
  ) {
    const named = typeof appEnv === 'string' && appEnv.trim() !== '' ? appEnv.trim() : '(unset)';
    super(
      code === 'pay.merchant_controls_unset'
        ? `PAY_MERCHANT_CONTROLS is unset or blank and APP_ENV=${named} is not an explicit dev or test run. Set it to "required". Refusing to boot.`
        : `PAY_MERCHANT_CONTROLS=off is only allowed when APP_ENV is exactly "dev" or "test" (APP_ENV=${named}). Set it to "required". Refusing to boot.`,
    );
    this.name = 'MerchantControlsBootError';
  }
}

export function resolveMerchantControlsMode(raw: string | undefined | null, appEnv: string | undefined | null): MerchantControlsMode {
  const devOrTest = isExplicitDevOrTest(appEnv);
  if (raw === undefined || raw === null || raw.trim() === '') {
    if (!devOrTest) throw new MerchantControlsBootError('pay.merchant_controls_unset', appEnv);
    return 'off';
  }
  const mode = parseMerchantControlsMode(raw);
  if (mode === 'off' && !devOrTest) throw new MerchantControlsBootError('pay.merchant_controls_off_refused', appEnv);
  return mode;
}
