import { defineCopy } from '../../../shared/i18n';

const en = {
  place: 'Where you are',
  placeOf: 'Your progress in {course}',
  done: 'Lessons done',
  doneOf: '{recorded} of {total}',
  thisLesson: 'This lesson',
  left: 'Reading left in the course',
  minutes: '{minutes} min',
  nothingLeft: 'None',
  onPage: 'On this page',
} as const;

const es: Record<keyof typeof en, string> = {
  place: 'Dónde estás',
  placeOf: 'Tu progreso en {course}',
  done: 'Lecciones hechas',
  doneOf: '{recorded} de {total}',
  thisLesson: 'Esta lección',
  left: 'Lectura que queda en el curso',
  minutes: '{minutes} min',
  nothingLeft: 'Nada',
  onPage: 'En esta página',
};

const fr: Record<keyof typeof en, string> = {
  place: 'Où vous en êtes',
  placeOf: 'Votre progression dans {course}',
  done: 'Leçons terminées',
  doneOf: '{recorded} sur {total}',
  thisLesson: 'Cette leçon',
  left: 'Lecture restante dans le cours',
  minutes: '{minutes} min',
  nothingLeft: 'Rien',
  onPage: 'Sur cette page',
};

export const readerDeskCopy = defineCopy('more.reader-desk', en, { es, fr });
