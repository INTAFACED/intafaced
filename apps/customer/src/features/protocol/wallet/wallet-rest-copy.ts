import { defineCopy } from '../../../shared/i18n';

type Translated<T> = { [K in keyof T]: string };

const en = {
  allWallets: 'All your wallets',
  afterConnect: 'Read after you connect',
  afterConnectWhy: 'Your venue balance and what is on its way are read from the venue once your wallet is connected.',
  venueBalance: 'Venue balance',
  madeTitle: 'Once your wallet is made',
  madeWhy: 'Its address and its venue connection show here after you create it with a passkey.',
  afterCreate: 'Shown after you create it',
} as const;

const es: Translated<typeof en> = {
  allWallets: 'Todas tus carteras',
  afterConnect: 'Se lee después de conectar',
  afterConnectWhy: 'Tu saldo en el venue y lo que está en camino se leen del venue cuando tu cartera está conectada.',
  venueBalance: 'Saldo en el venue',
  madeTitle: 'Cuando tu cartera esté creada',
  madeWhy: 'Su dirección y su conexión con el venue aparecen aquí después de crearla con una passkey.',
  afterCreate: 'Se muestra después de crearla',
};

const fr: Translated<typeof en> = {
  allWallets: 'Tous vos portefeuilles',
  afterConnect: 'Lu après la connexion',
  afterConnectWhy: 'Votre solde sur la plateforme et ce qui est en route sont lus une fois votre portefeuille connecté.',
  venueBalance: 'Solde sur la plateforme',
  madeTitle: 'Une fois votre portefeuille créé',
  madeWhy: 'Son adresse et sa connexion à la plateforme apparaissent ici après sa création avec une passkey.',
  afterCreate: 'Affiché après sa création',
};

export const walletRestCopy = defineCopy('protocol.wallet-rest', en, { es, fr });
