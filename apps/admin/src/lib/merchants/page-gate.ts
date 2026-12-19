import 'server-only';
import { requireFounderPage } from '@/lib/founder-page';
import type { PayCallContext } from './pay-call';

export async function requireMerchantsFounder(): Promise<PayCallContext> {
  const { session, config } = await requireFounderPage();
  return { session, config };
}
