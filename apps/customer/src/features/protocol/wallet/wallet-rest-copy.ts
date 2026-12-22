import { defineCopy } from '../../../shared/i18n';

type Translated<T> = { [K in keyof T]: string };

const en = {
  allWallets: 'All your wallets',
  afterConnect: 'Read after you connect',
  afterConnectWhy: 'Your venue balance and what is on its way are read from the venue, for a connected wallet only.',
  venueBalance: 'Venue balance',
  madeTitle: 'Your wallet’s own facts',
  madeWhy: 'Its address and its venue connection exist only after you create it with a passkey.',
  afterCreate: 'Shown after you create it',
} as const;

const es: Translated<typeof en> = {
  allWallets: 'Todas tus carteras',
  afterConnect: 'Se lee después de conectar',
  afterConnectWhy: 'Tu saldo en el venue y lo que está en camino se leen del venue, solo para una cartera conectada.',
  venueBalance: 'Saldo en el venue',
  madeTitle: 'Los datos de tu cartera',
  madeWhy: 'Su dirección y su conexión con el venue existen solo después de crearla con una passkey.',
  afterCreate: 'Se muestra después de crearla',
};

const fr: Translated<typeof en> = {
  allWallets: 'Tous vos portefeuilles',
  afterConnect: 'Lu après la connexion',
  afterConnectWhy: 'Votre solde sur la plateforme et ce qui est en route sont lus pour un portefeuille connecté uniquement.',
  venueBalance: 'Solde sur la plateforme',
  madeTitle: 'Les données de votre portefeuille',
  madeWhy: 'Son adresse et sa connexion à la plateforme n’existent qu’après sa création avec une passkey.',
  afterCreate: 'Affiché après sa création',
};

export const walletRestCopy = defineCopy('protocol.wallet-rest', en, { es, fr });
