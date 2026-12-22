export type DeskInstruction = 'GTC' | 'IOC' | 'FOK' | 'PO';

export interface BatchItem {
  readonly clientOrderId: string;
  readonly refused: boolean;
}

export type ScaleOutcome = 'lost' | 'unauthorized' | 'forbidden' | 'accounted' | 'refused';

export function scaleLockStays(outcome: ScaleOutcome): boolean {
  return outcome !== 'accounted' && outcome !== 'refused';
}
