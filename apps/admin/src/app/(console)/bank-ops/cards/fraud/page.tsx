import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { FraudPreviewDesk } from '@/components/card-fraud/desk';
import { readFraudPreview } from '@/lib/card-fraud/read';
import '@/components/desk.css';

export const dynamic = 'force-dynamic';

export default async function CardFraudPreviewPage() {
  requireModulePage('bank-ops');
  await requireFounderPage();
  return <FraudPreviewDesk read={await readFraudPreview()} />;
}
