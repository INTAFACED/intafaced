import { studyDef, type StudyKind } from './catalogue';
import type { StudyInstance } from './model';
import { useWords, type StudiesWords } from './words';

type Named = Pick<StudyInstance, 'inputs'> & { kind: string };

export function studyValues(study: Named): string {
  return studyDef(study.kind as StudyKind)
    .inputs.filter((input) => input.kind === 'period' || input.kind === 'number')
    .map((input) => study.inputs[input.key] ?? '')
    .filter((v) => v !== '')
    .join(' ');
}

export function chipText(study: Named, word: StudiesWords['word']): string {
  return [word(studyDef(study.kind as StudyKind).short), studyValues(study)].filter((v) => v !== '').join(' ');
}

export function useStudyChips(): (studies: readonly Named[]) => string[] {
  const { word } = useWords();
  return (studies) => studies.filter((one) => studyDef(one.kind as StudyKind)).map((one) => chipText(one, word));
}
