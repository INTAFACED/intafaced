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
  'scheduled transfers, which are switched off for now': 'scheduled transfers, which are switched off for now',
  'balances at a past date: a statement lists your lines but cannot yet show what you held on an earlier day':
    'balances at a past date: a statement lists your lines but cannot yet show what you held on an earlier day',
  'a payroll partner, so a salary can be paid into your account': 'a payroll partner, so a salary can be paid into your account',
  'the partner bank, which opens, reviews and closes your bank account':
    'the partner bank, which opens, reviews and closes your bank account',
  'published account fees, and a way to pay for a plan': 'published account fees, and a way to pay for a plan',
  'a card issuer and published card terms: a card made here is a simulation, not a real card':
    'a card issuer and published card terms: a card made here is a simulation, not a real card',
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
    'a payment partner, so a bank account can be linked and verified':
      'un socio de pagos, para poder vincular y verificar una cuenta bancaria',
    'a full check that this room shows your spending correctly': 'una comprobación completa de que esta sección muestra bien tus gastos',
    'business accounts: a business has no account of its own yet': 'cuentas de empresa: una empresa aún no tiene cuenta propia',
    'scheduled transfers, which are switched off for now': 'las transferencias programadas, que por ahora están desactivadas',
    'balances at a past date: a statement lists your lines but cannot yet show what you held on an earlier day':
      'los saldos en una fecha pasada: un extracto lista tus movimientos, pero aún no puede mostrar lo que tenías un día anterior',
    'a payroll partner, so a salary can be paid into your account':
      'un socio de nóminas, para que se pueda ingresar un salario en tu cuenta',
    'the partner bank, which opens, reviews and closes your bank account': 'el banco socio, que abre, revisa y cierra tu cuenta bancaria',
    'published account fees, and a way to pay for a plan': 'unas comisiones de cuenta publicadas y una forma de pagar un plan',
    'a card issuer and published card terms: a card made here is a simulation, not a real card':
      'un emisor de tarjetas y unas condiciones de tarjeta publicadas: una tarjeta creada aquí es una simulación, no una tarjeta real',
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
    'a payment partner, so a bank account can be linked and verified':
      'un partenaire de paiement, pour pouvoir lier et vérifier un compte bancaire',
    'a full check that this room shows your spending correctly':
      'une vérification complète que cet espace affiche correctement vos dépenses',
    'business accounts: a business has no account of its own yet':
      'les comptes d’entreprise : une entreprise n’a pas encore de compte à elle',
    'scheduled transfers, which are switched off for now': 'les virements programmés, qui sont désactivés pour l’instant',
    'balances at a past date: a statement lists your lines but cannot yet show what you held on an earlier day':
      'les soldes à une date passée : un relevé liste vos lignes, mais ne peut pas encore montrer ce que vous déteniez un jour antérieur',
    'a payroll partner, so a salary can be paid into your account':
      'un partenaire de paie, pour qu’un salaire puisse être versé sur votre compte',
    'the partner bank, which opens, reviews and closes your bank account':
      'la banque partenaire, qui ouvre, revoit et clôture votre compte bancaire',
    'published account fees, and a way to pay for a plan': 'des frais de compte publiés et un moyen de payer un forfait',
    'a card issuer and published card terms: a card made here is a simulation, not a real card':
      'un émetteur de cartes et des conditions de carte publiées : une carte créée ici est une simulation, pas une vraie carte',
    'a provider that encrypts your payment details': 'un prestataire qui chiffre vos coordonnées de paiement',
    'connected services for payment requests, bill pay and sending abroad':
      'des services connectés pour les demandes de paiement, le paiement de factures et les envois à l’étranger',
  } satisfies EveryReason,
});
