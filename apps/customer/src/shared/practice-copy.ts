import { defineCopy } from './i18n';

export const practiceCopy = defineCopy(
  'customer.practice',
  {
    word: 'Practice',
    means: 'Practice money at real market prices. It isn’t real money and can’t be withdrawn.',
    moves: 'Your trading account holds practice money, which can’t be deposited or withdrawn.',
    away: 'Real prices are away.',
    awaySince: 'Last price {age} ago.',
    awayUnknown: 'The time of the last price isn’t known.',
    awayOnly: 'You can cancel orders; nothing else goes out until prices are back.',
  },
  {
    es: {
      word: 'Práctica',
      means: 'Dinero de práctica a precios reales del mercado. No es dinero real y no se puede retirar.',
      moves: 'Tu cuenta de trading tiene dinero de práctica, que no se puede depositar ni retirar.',
      away: 'No llegan los precios reales.',
      awaySince: 'Último precio hace {age}.',
      awayUnknown: 'No se conoce la hora del último precio.',
      awayOnly: 'Puedes cancelar órdenes; no sale nada más hasta que vuelvan los precios.',
    },
    fr: {
      word: 'Entraînement',
      means: 'Argent d’entraînement aux prix réels du marché. Ce n’est pas de l’argent réel et il ne peut pas être retiré.',
      moves: 'Votre compte de trading contient de l’argent d’entraînement, qui ne peut être ni déposé ni retiré.',
      away: 'Les prix réels n’arrivent plus.',
      awaySince: 'Dernier prix il y a {age}.',
      awayUnknown: 'L’heure du dernier prix n’est pas connue.',
      awayOnly: 'Vous pouvez annuler des ordres ; rien d’autre ne part avant le retour des prix.',
    },
  },
);
