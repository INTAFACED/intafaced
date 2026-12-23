import { router } from '@intafaced/contracts/trpc';
import type { CampaignService } from './campaigns.js';
import type { ReferralService } from './referrals.js';
import type { RiskService } from './risk.js';
import type { TaskService } from './tasks.js';
import type { TrialPassService } from './trial-passes.js';
import type { VoucherService } from './vouchers.js';
import { campaignRoutes } from './routes/campaigns.js';
import { health } from './routes/kit.js';
import { pointsRoutes } from './routes/points.js';
import { referralRoutes } from './routes/referrals.js';
import { riskRoutes } from './routes/risk.js';
import { taskRoutes } from './routes/tasks.js';
import { trialPassRoutes } from './routes/trial-passes.js';
import { voucherRoutes } from './routes/vouchers.js';

export interface CampaignServices {
  campaigns: CampaignService;
  tasks: TaskService;
  vouchers: VoucherService;
  referrals?: ReferralService;
  trialPasses?: TrialPassService;
  risk?: RiskService;
}

export function createCampaignsRouter(services: CampaignServices) {
  const campaigns = campaignRoutes(services);
  const referrals = referralRoutes(services);
  const trialPasses = trialPassRoutes(services);
  const tasks = taskRoutes(services);
  const vouchers = voucherRoutes(services);
  const points = pointsRoutes();
  const risk = riskRoutes(services);
  return router({
    health,
    ...campaigns.customer,
    ...referrals.customer,
    ...tasks.customer,
    ...vouchers.customer,
    ...points.customer,
    ...risk.customer,
    ops: router({
      ...risk.ops,
      campaigns: router({
        ...campaigns.opsCampaigns,
        ...trialPasses.opsCampaigns,
        ...vouchers.opsCampaigns,
      }),
      ...tasks.ops,
    }),
  });
}

export type CampaignsRouter = ReturnType<typeof createCampaignsRouter>;
