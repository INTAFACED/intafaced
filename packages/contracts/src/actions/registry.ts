import { z } from 'zod';
import { positiveDecimal } from '../instruments.js';
import { amountSchema } from './amount.js';
import { accountRefSchema, type ThingKind } from './ref.js';

const ALL = ['screen', 'box', 'key', 'link', 'widget', 'extension', 'assistant', 'agent'] as const;
const HUMAN = ['screen', 'box', 'key'] as const;
export type Surface = (typeof ALL)[number];

const none = z.object({}).strict();
const side = z.enum(['buy', 'sell']);
const timeInForce = z.enum(['GTC', 'IOC', 'ALO']);

const orderInput = z.discriminatedUnion('type', [
  z.object({ type: z.literal('market'), side, amount: amountSchema, reduceOnly: z.boolean().optional() }).strict(),
  z
    .object({
      type: z.literal('limit'),
      side,
      amount: amountSchema,
      price: positiveDecimal,
      timeInForce: timeInForce.optional(),
      reduceOnly: z.boolean().optional(),
    })
    .strict(),
]);
const orderPreset = z
  .object({ type: z.enum(['market', 'limit']), side, amount: amountSchema, price: positiveDecimal, timeInForce, reduceOnly: z.boolean() })
  .partial()
  .strict();

const closeInput = z.discriminatedUnion('part', [
  z.object({ part: z.literal('all') }).strict(),
  z.object({ part: z.literal('fraction'), bps: z.string().regex(/^[1-9]\d{0,3}$/u, 'a share is 1 to 9999 basis points') }).strict(),
  z.object({ part: z.literal('size'), amount: positiveDecimal }).strict(),
]);

const leverageInput = z.object({ leverage: positiveDecimal, marginMode: z.enum(['cross', 'isolated']) }).strict();
const moveInput = z.object({ to: accountRefSchema, amount: positiveDecimal }).strict();

type ActsOn = ThingKind | 'app';
export type ActionSpec =
  | {
      readonly kind: 'money';
      readonly on: readonly ActsOn[];
      readonly input: z.ZodType;
      readonly preset: z.ZodType;
      readonly confirm: 'review' | 'single-cancel';
      readonly danger?: true;
      readonly surfaces: readonly Surface[];
    }
  | { readonly kind: 'go' | 'local'; readonly on: readonly ActsOn[]; readonly surfaces: readonly Surface[] };

export const ACTIONS = {
  'order.place': { kind: 'money', on: ['market'], input: orderInput, preset: orderPreset, confirm: 'review', surfaces: ALL },
  'order.cancel': { kind: 'money', on: ['order'], input: none, preset: none, confirm: 'single-cancel', surfaces: ['screen', 'box'] },
  'orders.cancel-all': { kind: 'money', on: ['market', 'account'], input: none, preset: none, confirm: 'review', surfaces: ALL },
  'position.close': { kind: 'money', on: ['position'], input: closeInput, preset: closeInput, confirm: 'review', surfaces: ALL },
  'position.reverse': { kind: 'money', on: ['position'], input: none, preset: none, confirm: 'review', danger: true, surfaces: ALL },
  'positions.flatten': { kind: 'money', on: ['account', 'position'], input: none, preset: none, confirm: 'review', surfaces: ALL },
  'leverage.set': {
    kind: 'money',
    on: ['market'],
    input: leverageInput,
    preset: leverageInput.partial(),
    confirm: 'review',
    surfaces: ALL,
  },
  'money.move': { kind: 'money', on: ['balance'], input: moveInput, preset: moveInput.partial(), confirm: 'review', surfaces: HUMAN },
  'view.open': { kind: 'go', on: ['view', 'market', 'position', 'order', 'balance'], surfaces: ALL },
  'balances.hide': { kind: 'local', on: ['app'], surfaces: HUMAN },
} as const satisfies Record<string, ActionSpec>;

export type ActionId = keyof typeof ACTIONS;
export type MoneyActionId = { [Id in ActionId]: (typeof ACTIONS)[Id]['kind'] extends 'money' ? Id : never }[ActionId];
export type LinkActionId = {
  [Id in MoneyActionId]: 'link' extends (typeof ACTIONS)[Id]['surfaces'][number] ? Id : never;
}[MoneyActionId];
export type ActionInput<Id extends MoneyActionId> = z.infer<(typeof ACTIONS)[Id]['input']>;
export type ActionPreset<Id extends MoneyActionId> = z.infer<(typeof ACTIONS)[Id]['preset']>;
