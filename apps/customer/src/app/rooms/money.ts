import type { Feature } from '../feature-registry';
import type { SharedNavigationCopyKey } from '../navigation-copy';
import { areaCopy, areaRooms, type RoomIn } from './room';

export const moneyCopy = areaCopy({
  en: {
    Bank: 'Bank',
    'The bank behind your balance': 'The bank behind your balance',
    Cards: 'Cards',
    'Your cards': 'Your cards',
    'Recovery claim': 'Recovery claim',
    'Claim the balances of someone who named you': 'Claim the balances of someone who named you',
    'Trades, orders and transfers': 'Trades, orders and transfers',
    'Profit and loss': 'Profit and loss',
    'What your trades have made or lost': 'What your trades have made or lost',
    'Move money': 'Move money',
    'Deposit, withdraw, send or pay yourself': 'Deposit, withdraw, send or pay yourself',
    'Transaction details': 'Transaction details',
    'Activity details': 'Activity details',
    Money: 'Money',
    'Holdings and available funds': 'Holdings and available funds',
    Holdings: 'Holdings',
    'Your assets in one ledger': 'Your assets in one ledger',
    Holding: 'Holding',
    Coin: 'Coin',
    'Asset details and actions': 'Asset details and actions',
    'Your holdings': 'Your holdings',
    Deposit: 'Deposit',
    'Add funds': 'Add funds',
    Withdraw: 'Withdraw',
    'Withdraw available funds': 'Withdraw available funds',
    Addresses: 'Addresses',
    'Approved addresses': 'Approved addresses',
    'Where your team lets withdrawals go': 'Where your team lets withdrawals go',
    'Withdrawals waiting for your team': 'Withdrawals waiting for your team',
    'Addresses you saved to withdraw to': 'Addresses you saved to withdraw to',
    'Supported assets': 'Supported assets',
    'What you can deposit and withdraw': 'What you can deposit and withdraw',
    'Approve address': 'Approve address',
    'Approve a new withdrawal address': 'Approve a new withdrawal address',
    'Money moving in and out': 'Money moving in and out',
    Spaces: 'Spaces',
    'Organise funds for your goals': 'Organise funds for your goals',
    'Add money': 'Add money',
    'Pay in by bank transfer, bank or card': 'Pay in by bank transfer, bank or card',
  },
  es: {
    Bank: 'Banco',
    'The bank behind your balance': 'El banco detrás de tu saldo',
    Cards: 'Tarjetas',
    'Your cards': 'Tus tarjetas',
    'Recovery claim': 'Reclamación de recuperación',
    'Claim the balances of someone who named you': 'Reclama los saldos de alguien que te nombró',
    'Move money': 'Mover dinero',
    'Deposit, withdraw, send or pay yourself': 'Deposita, retira, envía o págate a ti mismo',
    'Trades, orders and transfers': 'Operaciones, órdenes y transferencias',
    'Transaction details': 'Detalles de la transacción',
    'Activity details': 'Detalles de la actividad',
    Money: 'Dinero',
    'Holdings and available funds': 'Activos y fondos disponibles',
    Holdings: 'Activos',
    'Your assets in one ledger': 'Tus activos en un único libro contable',
    Holding: 'Activo',
    'Asset details and actions': 'Detalles y acciones del activo',
    'Your holdings': 'Tus activos',
    Deposit: 'Depositar',
    'Add funds': 'Añadir fondos',
    Withdraw: 'Retirar',
    'Withdraw available funds': 'Retira fondos disponibles',
    Addresses: 'Direcciones',
    'Approved addresses': 'Direcciones aprobadas',
    'Where your team lets withdrawals go': 'A dónde tu equipo deja ir los retiros',
    'Withdrawals waiting for your team': 'Retiros que esperan a tu equipo',
    'Addresses you saved to withdraw to': 'Direcciones que guardaste para retirar',
    'Supported assets': 'Activos admitidos',
    'What you can deposit and withdraw': 'Lo que puedes depositar y retirar',
    'Approve address': 'Aprobar dirección',
    'Approve a new withdrawal address': 'Aprobar una dirección de retiro nueva',
    'Money moving in and out': 'Entradas y salidas de dinero',
    Spaces: 'Espacios',
    'Organise funds for your goals': 'Organiza fondos para tus objetivos',
    'Add money': 'Añadir dinero',
    'Pay in by bank transfer, bank or card': 'Paga por transferencia, desde tu banco o con tarjeta',
  },
  fr: {
    Bank: 'Banque',
    'The bank behind your balance': 'La banque derrière ton solde',
    Cards: 'Cartes',
    'Your cards': 'Tes cartes',
    'Recovery claim': 'Demande de récupération',
    'Claim the balances of someone who named you': 'Réclamez les soldes d’une personne qui vous a désigné',
    'Move money': 'Déplacer de l’argent',
    'Deposit, withdraw, send or pay yourself': 'Déposez, retirez, envoyez ou payez-vous vous-même',
    'Trades, orders and transfers': 'Opérations, ordres et transferts',
    'Transaction details': 'Détails de la transaction',
    'Activity details': 'Détails de l’activité',
    Money: 'Argent',
    'Holdings and available funds': 'Avoirs et fonds disponibles',
    Holdings: 'Avoirs',
    'Your assets in one ledger': 'Vos actifs dans un seul registre comptable',
    Holding: 'Avoir',
    'Asset details and actions': 'Détails et actions de l’actif',
    'Your holdings': 'Vos avoirs',
    Deposit: 'Déposer',
    'Add funds': 'Ajouter des fonds',
    Withdraw: 'Retirer',
    'Withdraw available funds': 'Retirez les fonds disponibles',
    Addresses: 'Adresses',
    'Approved addresses': 'Adresses approuvées',
    'Where your team lets withdrawals go': 'Où ton équipe autorise les retraits',
    'Withdrawals waiting for your team': 'Retraits en attente de ton équipe',
    'Addresses you saved to withdraw to': 'Adresses enregistrées pour tes retraits',
    'Supported assets': 'Actifs pris en charge',
    'What you can deposit and withdraw': 'Ce que tu peux déposer et retirer',
    'Approve address': 'Approuver l’adresse',
    'Approve a new withdrawal address': 'Approuver une nouvelle adresse de retrait',
    'Money moving in and out': 'Entrées et sorties d’argent',
    Spaces: 'Espaces',
    'Organise funds for your goals': 'Organisez vos fonds selon vos objectifs',
    'Add money': 'Ajouter de l’argent',
    'Pay in by bank transfer, bank or card': 'Payez par virement, depuis votre banque ou par carte',
  },
});

type MoneyCopyKey = keyof (typeof moneyCopy)['en'] | SharedNavigationCopyKey;

const bankTable = {
  overview: { path: '/bank', title: 'Bank', description: 'The bank behind your balance', feature: 'bank-overview' },
  spaces: { path: '/bank/spaces', title: 'Spaces', description: 'Organise funds for your goals', feature: 'bank-spaces' },
  cards: { path: '/bank/cards', title: 'Cards', description: 'Your cards', feature: 'bank-cards' },
  recovery: {
    path: '/bank/recovery',
    title: 'Recovery claim',
    description: 'Claim the balances of someone who named you',
    feature: 'bank-recovery-claim',
  },
  'ramps-new': {
    path: '/bank/ramps/new',
    title: 'Add money',
    description: 'Pay in by bank transfer, bank or card',
    feature: 'bank-add-money',
    screen: 'money',
    alias: '/money/move?at=partner',
    inPlace: true,
  },
} as const satisfies Record<string, BankRoomRow>;

const bankFeatureRows = {
  'bank-overview': {
    label: 'Bank overview',
    status: 'live',
    reason: 'Holdings, spaces and the room list load from svc-bank',
    unlock: 'already live',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #1, #2, #3, #6 and #7 pass as a new TEST account (overview, terms, add and remove a currency, account details refusing with rail.bank, profile switch).',
  },
  'bank-spaces': {
    label: 'Spaces',
    status: 'live',
    reason: 'Spaces list, create and the owner limit load from svc-bank',
    unlock: 'already live',
    checked:
      'Real-app journeys run 39886483027 on main at dc30da1 (2026-10-23): J-bank-01 #4 creates a space and is refused at the TEST limit of 5.',
  },
  'bank-cards': {
    label: 'Cards',
    status: 'blocked',
    reason: 'No card issuer is connected (bank.no_card_issuer)',
    unlock: 'a card issuer, then a proof run of this room',
  },
  'bank-recovery-claim': {
    label: 'Recovery claim',
    status: 'blocked',
    reason:
      'A named heir claims a dead owner’s free balances with the owner’s recovery keys once two staff confirm the death notice (RC-identity-08). Its journey step has not passed on main',
    unlock: 'J-identity-05 #7 (RC-identity-08) passing in the Real-app journeys run on main',
  },
  'bank-add-money': {
    label: 'Add money',
    status: 'live',
    reason: 'Card, bank pull and bank transfer purchases run through the configured pay-in partner',
    unlock: 'already live',
    checked: 'Real-app journeys run 11655, J-wallet-01 #3 and J-bank-02 #1 to #7',
  },
} as const satisfies Record<string, Omit<Feature, 'id' | 'paths' | 'tab'>>;

type BankRoomRow = {
  path: string;
  title: MoneyCopyKey;
  description: MoneyCopyKey;
  business?: true;
  hidden?: true;
  feature?: keyof typeof bankFeatureRows;
  kit?: true;
  screen?: 'money';
  alias?: string;
  inPlace?: true;
};

export type BankRoomId = keyof typeof bankTable;
const rows: readonly BankRoomRow[] = Object.values(bankTable);

export function bankPath(id: BankRoomId): string {
  return bankTable[id].path;
}

const bankNavigationRows: readonly (RoomIn<'money'> & { title: MoneyCopyKey; description: MoneyCopyKey })[] = rows.map(
  ({ path, title, description, business, hidden, kit, screen, alias, inPlace }) => ({
    path,
    title,
    description,
    door: 'Money',
    area: 'money',
    ...(business ? { business } : {}),
    ...(hidden ? { hidden } : {}),
    ...(kit ? { kit } : {}),
    ...(screen ? { screen } : {}),
    ...(alias ? { alias, inPlace } : {}),
  }),
);

export const bankFeatures: readonly Feature[] = Object.entries(bankFeatureRows).map(([id, row]) => {
  const { label, status, reason, unlock } = row;
  const paths = rows.filter((room) => room.feature === id).map((room) => room.path);
  return {
    id,
    label,
    paths,
    status,
    reason,
    unlock,
    tab: 'money',
    ...('checked' in row ? { checked: row.checked } : {}),
  };
});

export const moneyRooms = areaRooms('money', moneyCopy, [
  { path: '/money', title: 'Money', description: 'Holdings and available funds', door: 'Money', area: 'money', screen: 'money' },
  {
    path: '/money/activity',
    title: 'Activity',
    description: 'Trades, orders and transfers',
    door: 'Money',
    area: 'money',
    screen: 'money',
  },
  {
    path: '/money/pnl',
    title: 'Profit and loss',
    description: 'What your trades have made or lost',
    door: 'Money',
    area: 'money',
    screen: 'money',
  },
  {
    path: '/money/move',
    title: 'Move money',
    description: 'Deposit, withdraw, send or pay yourself',
    door: 'Money',
    area: 'money',
    hidden: true,
    screen: 'money',
  },
  {
    path: '/money/activity/:id',
    title: 'Activity',
    description: 'Transaction details',
    door: 'Money',
    area: 'money',
    hidden: true,
    screen: 'money',
  },
  {
    path: '/money/balance/:asset',
    title: 'Activity',
    description: 'Activity details',
    door: 'Money',
    area: 'money',
    hidden: true,
    screen: 'money',
  },
  {
    path: '/coin/:asset',
    title: 'Coin',
    description: 'Asset details and actions',
    door: 'Home',
    area: 'money',
    hidden: true,
    open: true,
    screen: 'coin',
  },
  { path: '/portfolio', title: 'Holdings', description: 'Your assets in one ledger', door: 'Money', area: 'money', alias: '/money' },
  {
    path: '/portfolio/:asset',
    title: 'Holding',
    description: 'Asset details and actions',
    door: 'Money',
    area: 'money',
    alias: '/coin/:asset',
    hidden: true,
  },
  {
    path: '/money/asset/:asset',
    title: 'Holding',
    description: 'Asset details and actions',
    door: 'Money',
    area: 'money',
    alias: '/coin/:asset',
    hidden: true,
  },
  { path: '/uc/money', title: 'Money', description: 'Your holdings', door: 'Money', area: 'money', alias: '/money' },
  { path: '/uc/recharge', title: 'Deposit', description: 'Add funds', door: 'Money', area: 'money' },
  { path: '/uc/withdraw', title: 'Withdraw', description: 'Withdraw available funds', door: 'Money', area: 'money' },
  { path: '/uc/withdraw/approvals', title: 'Approvals', description: 'Withdrawals waiting for your team', door: 'Money', area: 'money' },
  {
    path: '/uc/withdraw/allowlist',
    title: 'Approved addresses',
    description: 'Where your team lets withdrawals go',
    door: 'Money',
    area: 'money',
  },
  { path: '/uc/withdraw/address', title: 'Addresses', description: 'Addresses you saved to withdraw to', door: 'Money', area: 'money' },
  {
    path: '/uc/assets',
    title: 'Supported assets',
    description: 'What you can deposit and withdraw',
    door: 'Money',
    area: 'money',
    screen: 'money',
    alias: '/money/move?at=assets',
    inPlace: true,
  },
  {
    path: '/approveAddress',
    kit: true,
    title: 'Approve address',
    description: 'Approve a new withdrawal address',
    door: 'Money',
    area: 'money',
    hidden: true,
  },
  {
    path: '/uc/record',
    title: 'Activity',
    description: 'Money moving in and out',
    door: 'Money',
    area: 'money',
    alias: '/money/activity',
  },
  ...bankNavigationRows,
]);
