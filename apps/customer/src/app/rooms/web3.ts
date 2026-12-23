import { WEB3_ROUTES } from '../../features/protocol/routes';
import { areaCopy, areaRooms, type RoomIn } from './room';

const WEB3_DESCRIPTION = {
  wallet: 'Your wallet and its activity',
} as const;

export const web3Copy = areaCopy({
  en: {
    chain: 'Chain',
    dex: 'DEX',
    protocol: 'Protocol',
    wallet: 'Wallet',
    'Your wallet and its activity': 'Your wallet and its activity',
  },
  es: {
    chain: 'Cadena',
    dex: 'DEX',
    protocol: 'Protocolo',
    wallet: 'Monedero',
  },
  fr: {
    chain: 'Chaîne',
    dex: 'DEX',
    protocol: 'Protocole',
    wallet: 'Portefeuille',
  },
});

type Web3Row = RoomIn<'web3'> & { title: keyof typeof web3Copy.en; description: keyof typeof web3Copy.en };

export const web3Rooms = areaRooms(
  'web3',
  web3Copy,
  WEB3_ROUTES.map((route): Web3Row => ({
    path: route.path,
    title: route.room,
    description: WEB3_DESCRIPTION[route.room],
    area: 'web3',
    ...(route.path === `/${route.room}` ? {} : { hidden: true }),
  })),
);
