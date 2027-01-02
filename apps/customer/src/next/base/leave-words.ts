/** What "I'm leaving" is called on its button, in Search and on its receipt: what it does, and nothing about being safe. That only the check afterwards says. */
import type { Draft } from '../plug.ts';

type Leave = Extract<Draft, { do: 'leave' }>;
const some = (n: number, one: string, more: string): string => (n === 1 ? `1 ${one}` : `${n} ${more}`);
export const leaveTitle = ({ orders, stops }: Pick<Leave, 'orders' | 'stops'>): string => {
  const does = [
    ...(stops.length ? [`Set ${some(stops.length, 'stop loss', 'stop losses')}`] : []),
    ...(orders.length ? [`Cancel ${some(orders.length, 'order', 'orders')}`] : []),
  ];
  return does.map((one, i) => (i ? one.toLowerCase() : one)).join(', ') || 'Check again';
};
/** What somebody types to leave, and not to ask. */
export const LEAVING: readonly string[] = [
  'walk away',
  'leave the desk',
  'i’m leaving',
  "i'm leaving",
  'im leaving',
  'i am leaving',
  'away from my desk',
];
const bare = (text: string): string =>
  text
    .trim()
    .toLowerCase()
    .replace(/[.!]+$/, '')
    .replace(/\b(?:my|the) /g, '');
export const asksToLeave = (text: string): boolean => LEAVING.some((one) => bare(one) === bare(text));
