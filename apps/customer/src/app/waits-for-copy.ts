import { defineCopy } from '../shared/i18n';

const messages = {
  'custody withdrawals to be connected': 'custody withdrawals to be connected',
  'published settlement rules for live option orders': 'published settlement rules for live option orders',
  'approval of the leader fee share and of the countries where copy trading is allowed':
    'approval of the leader fee share and of the countries where copy trading is allowed',
  'a later release: scheduled execution and the quote desk are not part of the first one':
    'a later release: scheduled execution and the quote desk are not part of the first one',
  'a later release: algo trading is not part of the first one': 'a later release: algo trading is not part of the first one',
  'a provider that encrypts your payment details': 'a provider that encrypts your payment details',
  'connected services for payment requests, bill pay and sending abroad':
    'connected services for payment requests, bill pay and sending abroad',
} as const;

export type WaitsFor = keyof typeof messages;
type EveryReason = Record<WaitsFor, string>;

export const waitsForCopy: ReturnType<typeof defineCopy<typeof messages>> = defineCopy('customer.waits-for', messages, {
  es: {
    'custody withdrawals to be connected': 'la conexión de los retiros en custodia',
    'published settlement rules for live option orders': 'unas reglas de liquidación publicadas para las órdenes reales de opciones',
    'approval of the leader fee share and of the countries where copy trading is allowed':
      'la aprobación de la parte de comisión del líder y de los países donde se permite el copy trading',
    'a later release: scheduled execution and the quote desk are not part of the first one':
      'una versión posterior: la ejecución programada y la mesa de cotizaciones no forman parte de la primera',
    'a later release: algo trading is not part of the first one':
      'una versión posterior: el trading algorítmico no forma parte de la primera',
    'a provider that encrypts your payment details': 'un proveedor que cifre tus datos de pago',
    'connected services for payment requests, bill pay and sending abroad':
      'servicios conectados para solicitudes de pago, pago de facturas y envíos al extranjero',
  } satisfies EveryReason,
  fr: {
    'custody withdrawals to be connected': 'la connexion des retraits en conservation',
    'published settlement rules for live option orders': 'des règles de règlement publiées pour les ordres réels d’options',
    'approval of the leader fee share and of the countries where copy trading is allowed':
      'l’approbation de la part de commission du meneur et des pays où le copy trading est autorisé',
    'a later release: scheduled execution and the quote desk are not part of the first one':
      'une version ultérieure : l’exécution programmée et le desk de cotation ne font pas partie de la première',
    'a later release: algo trading is not part of the first one':
      'une version ultérieure : le trading algorithmique ne fait pas partie de la première',
    'a provider that encrypts your payment details': 'un prestataire qui chiffre vos coordonnées de paiement',
    'connected services for payment requests, bill pay and sending abroad':
      'des services connectés pour les demandes de paiement, le paiement de factures et les envois à l’étranger',
  } satisfies EveryReason,
});
