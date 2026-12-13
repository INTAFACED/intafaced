import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { AcademyCoursesDesk } from '@/components/academy-courses-desk';
import { loadCourseList } from '@/lib/academy/courses-server';

export default async function Page() {
  requireModulePage('academy-ops');
  const founder = await requireFounderPage();
  return <AcademyCoursesDesk initial={await loadCourseList(founder)} />;
}
