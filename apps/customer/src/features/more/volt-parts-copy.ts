import { defineCopy } from '../../shared/i18n';

/**
 * The words under a table that shows only its first rows (`ScrollTable` in volt-parts.tsx, `Limit` in common.tsx and catalogue-parts.tsx), apart
 * from More's catalog: the trading desk draws these tables, and More's catalog is every one of More's labels.
 */
const en = {
  showing: 'Showing ',
  requestedLimit: ' · up to ',
  atATime: ' at a time.',
  showMore: 'Show more',
  publishedLimit: 'The most that can be shown is ',
  olderRows: '; older entries can’t be loaded here.',
};
const es = {
  showing: 'Mostrando ',
  requestedLimit: ' · hasta ',
  atATime: ' a la vez.',
  showMore: 'Mostrar más',
  publishedLimit: 'Lo máximo que se puede mostrar es ',
  olderRows: '; aquí no se pueden cargar entradas anteriores.',
};
const fr = {
  showing: 'Affichage de ',
  requestedLimit: ' · jusqu’à ',
  atATime: ' à la fois.',
  showMore: 'Afficher plus',
  publishedLimit: 'Le maximum affichable est de ',
  olderRows: ' ; les entrées plus anciennes ne peuvent pas être chargées ici.',
};
export const voltPartsCopy = defineCopy('customer.more.parts', en, { es, fr });
