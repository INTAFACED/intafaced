import { z } from 'zod';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { PAY_MERCHANT_ANALYTICS_DECLINES } from '@intafaced/contracts/pay-merchant-analytics-procedures';
import {
  volumePointSchema,
  volumeSchema,
  feePointSchema,
  feesSchema,
} from '@intafaced/contracts/customer-pay-portal-settings-analytics-schemas';

// mirrors origin/feat/pay-portal-be-profile-analytics:packages/contracts/src/merchant-portal.ts; import from @intafaced/contracts after merge
// Parsed tolerantly: unknown keys are ignored.

export type VolumePoint = z.infer<typeof volumePointSchema>;
export type VolumePage = z.infer<typeof volumeSchema>;

export type FeePoint = z.infer<typeof feePointSchema>;
export type FeesPage = z.infer<typeof feesSchema>;

export type Declines = ProcedureOutput<typeof PAY_MERCHANT_ANALYTICS_DECLINES>;
