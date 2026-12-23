import type { ListedMarket } from '../rooms/api';

export const isComplete = (m: ListedMarket): boolean => Boolean(m.optionType && m.strike && m.expiryDatetime && m.contractSize);
export const isOpen = (m: ListedMarket): boolean => m.orderable && m.active && m.sessionOpen;
