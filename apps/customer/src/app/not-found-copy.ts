import { defineCopy } from '../shared/i18n';

const messages = {
  'Not found': 'Not found',
  'Nothing lives at this address.': 'Nothing lives at this address.',
  'Go home': 'Go home',
  'Search for it': 'Search for it',
  Agents: 'Agents',
  Money: 'Money',
  'Trade on the desk': 'Trade on the desk',
  'Ways on': 'Ways on',
} as const;

export const notFoundCopy: ReturnType<typeof defineCopy<typeof messages>> = defineCopy('customer.not-found', messages, {
  es: {
    'Not found': 'No encontrado',
    'Nothing lives at this address.': 'No hay nada en esta dirección.',
    'Go home': 'Ir al inicio',
    'Search for it': 'Buscarlo',
    Agents: 'Agentes',
    Money: 'Dinero',
    'Trade on the desk': 'Operar en el escritorio',
    'Ways on': 'Seguir por aquí',
  },
  fr: {
    'Not found': 'Introuvable',
    'Nothing lives at this address.': 'Rien ne se trouve à cette adresse.',
    'Go home': 'Aller à l’accueil',
    'Search for it': 'Le chercher',
    Agents: 'Agents',
    Money: 'Argent',
    'Trade on the desk': 'Trader sur le bureau',
    'Ways on': 'Pour continuer',
  },
});
