import { defineCopy } from '../shared/i18n';

const messages = {
  'a provider that encrypts your payment details': 'a provider that encrypts your payment details',
} as const;

type EveryReason = Record<keyof typeof messages, string>;

export const waitsForCopy: ReturnType<typeof defineCopy<typeof messages>> = defineCopy('customer.waits-for', messages, {
  es: {
    'a provider that encrypts your payment details': 'un proveedor que cifre tus datos de pago',
  } satisfies EveryReason,
  fr: {
    'a provider that encrypts your payment details': 'un prestataire qui chiffre vos coordonnées de paiement',
  } satisfies EveryReason,
});
