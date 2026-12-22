import { defineCopy, type CopyMessage } from '../../../shared/i18n';

type Translated<T> = { [K in keyof T]: T[K] extends string ? string : Exclude<CopyMessage, string> };

const en = {
  facts: 'Your spaces at a glance',
  spaces: 'Spaces',
  named: 'Named',
  targets: 'With a target',
  locked: 'Locked',
  assets: 'Assets',
  none: 'None',
  reading: 'Reading',
  unread: 'Not read',
} as const;

const es: Translated<typeof en> = {
  facts: 'Tus espacios de un vistazo',
  spaces: 'Espacios',
  named: 'Con nombre',
  targets: 'Con objetivo',
  locked: 'Bloqueados',
  assets: 'Activos',
  none: 'Ninguno',
  reading: 'Leyendo',
  unread: 'No leído',
};

const fr: Translated<typeof en> = {
  facts: 'Vos espaces en un coup d’œil',
  spaces: 'Espaces',
  named: 'Nommés',
  targets: 'Avec un objectif',
  locked: 'Verrouillés',
  assets: 'Actifs',
  none: 'Aucun',
  reading: 'Lecture',
  unread: 'Non lu',
};

export const spacesDeskCopy = defineCopy('money.spaces-desk', en, { es, fr });
