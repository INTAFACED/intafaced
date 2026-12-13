import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { KbEditor } from '@/components/support-kb-editor';
import { loadKbAuthoring } from '@/lib/support/kb-authoring-server';

export default async function SupportArticlesPage() {
  requireModulePage('support');
  const founder = await requireFounderPage();
  return <KbEditor initial={await loadKbAuthoring(founder, null)} />;
}
