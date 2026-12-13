import { WEB3_ROUTES } from '../../features/protocol/routes';
import { areaCopy, areaRooms, type RoomIn } from './room';

const WEB3_DESCRIPTION = {
  chain: 'Blocks, validators and chain status',
  dex: 'Swap and liquidity',
  protocol: 'Contracts, rails and audit',
  wallet: 'Your wallet and its activity',
} as const;

export const web3Copy = areaCopy({
  en: {
    'Blocks, validators and chain status': 'Blocks, validators and chain status',
    'Swap and liquidity': 'Swap and liquidity',
    'Contracts, rails and audit': 'Contracts, rails and audit',
    chain: 'Chain',
    dex: 'DEX',
    protocol: 'Protocol',
    wallet: 'Wallet',
    'Your wallet and its activity': 'Your wallet and its activity',
  },
  es: {
    'Blocks, validators and chain status': 'Bloques, validadores y estado de la cadena',
    'Swap and liquidity': 'Intercambio y liquidez',
    'Contracts, rails and audit': 'Contratos, vías y auditoría',
    chain: 'Cadena',
    dex: 'DEX',
    protocol: 'Protocolo',
    wallet: 'Monedero',
  },
  fr: {
    'Blocks, validators and chain status': 'Blocs, validateurs et état de la chaîne',
    'Swap and liquidity': 'Échange et liquidité',
    'Contracts, rails and audit': 'Contrats, rails et audit',
    chain: 'Chaîne',
    dex: 'DEX',
    protocol: 'Protocole',
    wallet: 'Portefeuille',
  },
});

type Web3Row = RoomIn<'web3'> & { title: keyof typeof web3Copy.en; description: keyof typeof web3Copy.en };

export const web3Rooms = areaRooms('web3', web3Copy, [
  ...WEB3_ROUTES.map((route): Web3Row => ({
    path: route.path,
    title: route.room,
    description: WEB3_DESCRIPTION[route.room],
    area: 'web3',
    ...(route.path === `/${route.room}` ? {} : { hidden: true }),
  })),
  ...(['chain', 'dex', 'protocol', 'wallet'] as const).map((slug): Web3Row => ({
    path: `/${slug}/*`,
    title: slug,
    description: WEB3_DESCRIPTION[slug],
    area: 'web3',
    hidden: true,
  })),
]);
