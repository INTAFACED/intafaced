import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { AcademyModerationDesk } from '@/components/academy-moderation-desk';
import { loadModeration } from '@/lib/academy/team-server';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function Page({ searchParams }: { searchParams: Promise<{ courseId?: string }> }) {
  requireModulePage('academy-ops');
  const operator = await requireFounderPage();
  const { courseId } = await searchParams;
  const course = typeof courseId === 'string' && UUID.test(courseId) ? courseId.toLowerCase() : null;
  return <AcademyModerationDesk key={course ?? 'all'} initial={await loadModeration(operator, course)} />;
}
