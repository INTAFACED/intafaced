import type { academyLmsCopy as copy } from './academy-lms-copy';
import type { AcademyPath } from './academy-lms';

const pathKeys = {
  foundations: 'pathFoundations',
  markets: 'pathMarkets',
  builder: 'pathBuilder',
  sovereign: 'pathSovereign',
} as const;
const kindKeys = { playbook: 'kindPlaybook', workbook: 'kindWorkbook', lesson: 'kindLesson' } as const;
export const kindLabel = (t: (typeof copy)['t'], kind: string): string =>
  kind in kindKeys ? t(kindKeys[kind as keyof typeof kindKeys]) : kind;
const typeKeys = { lesson: 'outlineLesson', quiz: 'outlineQuiz', assignment: 'outlineAssignment' } as const;
export const itemTypeLabel = (t: (typeof copy)['t'], type: keyof typeof typeKeys): string => t(typeKeys[type]);
export const pathLabel = (t: (typeof copy)['t'], path: AcademyPath) => t(pathKeys[path]);
