import { createHash } from 'node:crypto';
import type { CampaignsRefusalCode } from '@intafaced/contracts/campaigns-drops';
import type { CampaignRefusalCode } from '@intafaced/contracts/campaigns-catalogue';

export class CampaignsError extends Error {
  constructor(
    readonly code: CampaignsRefusalCode | CampaignRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'CampaignsError';
  }
}

export const normalCode = (raw: string) => raw.trim().toUpperCase();
export const codeHashOf = (raw: string) => createHash('sha256').update(normalCode(raw), 'utf8').digest('hex');
export const lastFourOf = (raw: string) => normalCode(raw).slice(-4);
export const maskedCode = (lastFour: string) => `…${lastFour}`;
