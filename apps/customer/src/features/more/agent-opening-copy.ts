import { defineCopy } from '../../shared/i18n';

/** What the venue wants before it opens an account for an assistant: said where somebody starts opening one, before they type. */
const en = {
  needed: '{venue} opens a sub-account only for a wallet that has traded at least {needed} USD there.',
  noWallet: 'Connect your wallet to see how much it counts for yours.',
  asking: 'Asking {venue} how much it counts for your wallet…',
  short: 'It counts {traded} USD for your wallet, so you can’t create an agent account.',
  unread: 'We could not read how much it counts for your wallet.',
  never:
    'Practice money has one account for each person, and that one is yours. An assistant needs an account of its own, so you can’t connect one here.',
} as const;
const es = {
  needed: '{venue} abre una subcuenta solo para una cartera que haya operado allí al menos {needed} USD.',
  noWallet: 'Conecta tu cartera para ver cuánto le cuenta a la tuya.',
  asking: 'Preguntando a {venue} cuánto le cuenta a tu cartera…',
  short: 'A tu cartera le cuenta {traded} USD, así que no puedes crear una cuenta de agente.',
  unread: 'No pudimos leer cuánto le cuenta a tu cartera.',
  never:
    'El dinero de práctica tiene una sola cuenta por persona, y esa es la tuya. Un asistente necesita su propia cuenta, así que aquí no puedes conectar uno.',
};
const fr = {
  needed: '{venue} n’ouvre un sous-compte que pour un portefeuille qui y a déjà échangé au moins {needed} USD.',
  noWallet: 'Connecte ton portefeuille pour voir combien il compte pour le tien.',
  asking: 'On demande à {venue} combien il compte pour ton portefeuille…',
  short: 'Il compte {traded} USD pour ton portefeuille, donc tu ne peux pas créer de compte d’agent.',
  unread: 'Nous n’avons pas pu lire combien il compte pour ton portefeuille.',
  never:
    'L’argent d’entraînement n’a qu’un compte par personne, et c’est le tien. Un assistant a besoin de son propre compte, donc tu ne peux pas en connecter un ici.',
};

export const agentOpeningCopy = defineCopy('more.agents.opening', en, { es, fr });
