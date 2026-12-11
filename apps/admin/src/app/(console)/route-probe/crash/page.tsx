import { requireFounderPage } from '@/lib/founder-page';
import { notFound } from 'next/navigation';

export default async function RouteProbeCrashPage(): Promise<never> {
  await requireFounderPage();
  if (process.env.ADMIN_ROUTE_PROBE !== '1') {
    notFound();
  }
  throw new Error('admin.route_probe.render_error');
}
