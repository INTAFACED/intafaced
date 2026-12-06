import { defineCopy } from '../shared/i18n';

/**
 * What a blocked room waits for, in a customer's words. A feature row's `waitsFor` is one of these keys,
 * so the type refuses a reason with no entry here, and each language below must write every one.
 */
const messages = {
  'custody withdrawals to be connected': 'custody withdrawals to be connected',
  'published settlement rules for live option orders': 'published settlement rules for live option orders',
  'approval of the leader fee share and of the countries where copy trading is allowed':
    'approval of the leader fee share and of the countries where copy trading is allowed',
  'a later release: scheduled execution and the quote desk are not part of the first one':
    'a later release: scheduled execution and the quote desk are not part of the first one',
  'a later release: algo trading is not part of the first one': 'a later release: algo trading is not part of the first one',
  'a payment partner, so a bank account can be linked and verified': 'a payment partner, so a bank account can be linked and verified',
  'a full check that this room shows your spending correctly': 'a full check that this room shows your spending correctly',
  'business accounts: a business has no account of its own yet': 'business accounts: a business has no account of its own yet',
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
    'a payment partner, so a bank account can be linked and verified':
      'un socio de pagos, para poder vincular y verificar una cuenta bancaria',
    'a full check that this room shows your spending correctly': 'una comprobación completa de que esta sección muestra bien tus gastos',
    'business accounts: a business has no account of its own yet': 'cuentas de empresa: una empresa aún no tiene cuenta propia',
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
    'a payment partner, so a bank account can be linked and verified':
      'un partenaire de paiement, pour pouvoir lier et vérifier un compte bancaire',
    'a full check that this room shows your spending correctly':
      'une vérification complète que cet espace affiche correctement vos dépenses',
    'business accounts: a business has no account of its own yet':
      'les comptes d’entreprise : une entreprise n’a pas encore de compte à elle',
  } satisfies EveryReason,
});
