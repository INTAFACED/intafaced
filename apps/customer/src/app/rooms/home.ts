import { areaCopy, areaRooms } from './room';

export const homeCopy = areaCopy({
  en: {
    'Your money and markets': 'Your money and markets',
  },
  es: {
    'Your money and markets': 'Tu dinero y los mercados',
  },
  fr: {
    'Your money and markets': 'Votre argent et les marchés',
  },
});

export const homeRooms = areaRooms('home', homeCopy, [
  { path: '/home', title: 'Home', description: 'Your money and markets', door: 'Home', area: 'home', screen: 'home' },
]);
