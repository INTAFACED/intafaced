import { router } from '@intafaced/contracts/trpc';
import { pointsProgramme, refusePoints } from '../points.js';
import { mapError, refusalOf } from './kit.js';
import {
  CAMPAIGNS_POINTS_PROGRAMME,
  CAMPAIGNS_POINTS_CONVERT,
  CAMPAIGNS_POINTS_REDEEM,
} from '@intafaced/contracts/campaigns-points-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';

export function pointsRoutes() {
  return {
    customer: {
      points: router({
        programme: mountRecord(CAMPAIGNS_POINTS_PROGRAMME, () => pointsProgramme(), refusalOf),
        convert: mountRecord(
          CAMPAIGNS_POINTS_CONVERT,
          () => {
            try {
              refusePoints('convert');
            } catch (err) {
              mapError(err);
            }
          },
          refusalOf,
        ),
        redeem: mountRecord(
          CAMPAIGNS_POINTS_REDEEM,
          () => {
            try {
              refusePoints('redeem');
            } catch (err) {
              mapError(err);
            }
          },
          refusalOf,
        ),
      }),
    },
  };
}
