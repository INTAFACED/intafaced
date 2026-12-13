export type DeskInstruction = 'GTC' | 'IOC' | 'FOK' | 'PO';

export function placeInstruction(choice: DeskInstruction): { timeInForce: DeskInstruction; postOnly: boolean } {
  if (choice === 'PO') return { timeInForce: 'PO', postOnly: true };
  return { timeInForce: choice, postOnly: false };
}

export interface BatchItem {
  readonly clientOrderId: string;
  readonly refused: boolean;
}

export type ScaleOutcome = 'lost' | 'unauthorized' | 'forbidden' | 'accounted' | 'refused';

export function scaleLockStays(outcome: ScaleOutcome): boolean {
  return outcome !== 'accounted' && outcome !== 'refused';
}
