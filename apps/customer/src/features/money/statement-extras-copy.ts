import { defineCopy } from '../../shared/i18n';

const en = {
  totalsTitle: 'Total of these lines, per coin (money in minus money out; not a balance)',
  totalsNone: 'No lines in these dates.',
  totalLine: '{asset}: {net} ({lines} lines)',
} as const;

const es: Record<keyof typeof en, string> = {
  totalsTitle: 'Total de estos movimientos, por moneda (entradas menos salidas; no es un saldo)',
  totalsNone: 'No hay movimientos en estas fechas.',
  totalLine: '{asset}: {net} ({lines} movimientos)',
};

const fr: Record<keyof typeof en, string> = {
  totalsTitle: 'Total de ces lignes, par actif (entrées moins sorties ; pas un solde)',
  totalsNone: 'Aucune ligne à ces dates.',
  totalLine: '{asset} : {net} ({lines} lignes)',
};

export const statementExtrasCopy = defineCopy('customer.money.statement-extras', en, { es, fr });
