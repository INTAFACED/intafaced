import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { QuantLibraryDesk } from '@/components/quant-library-desk';
import { loadLibraryDesk } from '@/lib/quant-library-ops/server';

export default async function Page() {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  return <QuantLibraryDesk initial={await loadLibraryDesk(founder)} />;
}
