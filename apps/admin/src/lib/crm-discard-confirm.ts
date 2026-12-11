export type DiscardQuestion = { id: number; prompt: string };

export function keepEditingBeforeSave(confirm: { pending(): boolean; answer(discard: boolean): void }): boolean {
  if (!confirm.pending()) return false;
  confirm.answer(false);
  return true;
}

export function createDiscardConfirm(onChange: (question: DiscardQuestion | null) => void) {
  let counter = 0;
  let open: { question: DiscardQuestion; settle: (discard: boolean) => void } | null = null;
  const close = (discard: boolean) => {
    const current = open;
    if (!current) return;
    open = null;
    onChange(null);
    current.settle(discard);
  };
  return {
    ask(prompt: string): Promise<boolean> {
      if (open) close(false);
      const question = { id: ++counter, prompt };
      return new Promise<boolean>((settle) => {
        open = { question, settle };
        onChange(question);
      });
    },
    answer(discard: boolean): void {
      close(discard);
    },
    pending(): boolean {
      return open !== null;
    },
  };
}
