import { defineCopy } from '../../../shared/i18n';

const messages = {
  'Every room': 'Every room',
  'Every room in this app': 'Every room in this app',
  'Open to everyone': 'Open to everyone',
  'Closest to this address': 'Closest to this address',
  'No room has a name like this address.': 'No room has a name like this address.',
  'Ways on': 'Ways on',
} as const;

export const directoryCopy: ReturnType<typeof defineCopy<typeof messages>> = defineCopy('customer.room-directory', messages, {
  es: {
    'Every room': 'Todas las salas',
    'Every room in this app': 'Todas las salas de esta app',
    'Open to everyone': 'Abiertas a todos',
    'Closest to this address': 'Lo más parecido a esta dirección',
    'No room has a name like this address.': 'Ninguna sala se llama como esta dirección.',
    'Ways on': 'Seguir por aquí',
  },
  fr: {
    'Every room': 'Toutes les pièces',
    'Every room in this app': 'Toutes les pièces de cette app',
    'Open to everyone': 'Ouvertes à tous',
    'Closest to this address': 'Le plus proche de cette adresse',
    'No room has a name like this address.': 'Aucune pièce ne porte un nom proche de cette adresse.',
    'Ways on': 'Pour continuer',
  },
});
