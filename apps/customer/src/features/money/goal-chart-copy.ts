import { defineCopy } from '../../shared/i18n';

const en = {
  goalLabel: 'Progress toward the savings target',
  goalProgress: '{current} of {target} {asset}',
  goalReached: 'Target reached',
  chartTitle: 'Inflow and outflow in this window',
  inflow: 'Inflow',
  outflow: 'Outflow',
  net: 'Net',
} as const;
const es = {
  goalLabel: 'Avance hacia el objetivo de ahorro',
  goalProgress: '{current} de {target} {asset}',
  goalReached: 'Objetivo alcanzado',
  chartTitle: 'Entradas y salidas en esta ventana',
  inflow: 'Entradas',
  outflow: 'Salidas',
  net: 'Neto',
} satisfies Record<keyof typeof en, string>;
const fr = {
  goalLabel: 'Progression vers l’objectif d’épargne',
  goalProgress: '{current} sur {target} {asset}',
  goalReached: 'Objectif atteint',
  chartTitle: 'Entrées et sorties sur cette fenêtre',
  inflow: 'Entrées',
  outflow: 'Sorties',
  net: 'Net',
} satisfies Record<keyof typeof en, string>;
export const goalChartCopy = defineCopy('bank.goalChart', en, { es, fr });
