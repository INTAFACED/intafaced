import { encodeEventTopics, type AbiEvent, type Hex } from 'viem';

export const BOOK_SIDES = ['bid', 'ask'] as const;

export const TAKER_SIDES = ['buy', 'sell'] as const;

const bookLevelEvent = {
  type: 'event',
  name: 'BookLevel',
  inputs: [
    { name: 'market', type: 'bytes32', indexed: true },
    { name: 'side', type: 'uint8', indexed: false },
    { name: 'price', type: 'uint256', indexed: false },
    { name: 'quantity', type: 'uint256', indexed: false },
  ],
} as const satisfies AbiEvent;

const fillEvent = {
  type: 'event',
  name: 'Fill',
  inputs: [
    { name: 'market', type: 'bytes32', indexed: true },
    { name: 'maker', type: 'address', indexed: true },
    { name: 'taker', type: 'address', indexed: true },
    { name: 'price', type: 'uint256', indexed: false },
    { name: 'quantity', type: 'uint256', indexed: false },
    { name: 'takerSide', type: 'uint8', indexed: false },
  ],
} as const satisfies AbiEvent;

const positionEvent = {
  type: 'event',
  name: 'Position',
  inputs: [
    { name: 'market', type: 'bytes32', indexed: true },
    { name: 'account', type: 'address', indexed: true },
    { name: 'size', type: 'int256', indexed: false },
    { name: 'entryPrice', type: 'uint256', indexed: false },
  ],
} as const satisfies AbiEvent;

export const venueAbi = [bookLevelEvent, fillEvent, positionEvent] as const;

export type VenueEventName = (typeof venueAbi)[number]['name'];

export const VENUE_TOPICS: ReadonlyMap<Hex, VenueEventName> = new Map(
  venueAbi.map((event) => [encodeEventTopics({ abi: venueAbi, eventName: event.name })[0] as Hex, event.name]),
);
