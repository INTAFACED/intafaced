import type { ScreeningStatus } from '@intafaced/config';

export interface ScreeningBootLogger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/**
 * External: GitHub masks a secret in CI logs only when it prints verbatim.
 */
export function logScreeningAtBoot(log: ScreeningBootLogger, appEnv: string, screening: ScreeningStatus): void {
  log[screening.configured ? 'info' : 'warn'](
    {
      appEnv,
      configured: screening.configured,
      declaration: screening.declaration,
      moneyGrade: screening.moneyGrade,
      blocked: screening.blockedRegions.length,
      sourceSet: screening.sourceSet,
    },
    screening.summary,
  );
}
