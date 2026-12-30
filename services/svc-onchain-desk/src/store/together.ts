/**
 * Turns "one question for each row" into "one question for all rows", without changing who asks. Everything that is asked before the program
 * waits for something else goes out together. `ask` answers in the order of the questions.
 */
export function together<Q, A>(ask: (questions: readonly Q[]) => Promise<readonly A[]>, atMost = 1_000): (question: Q) => Promise<A> {
  type Waiting = { readonly question: Q; readonly resolve: (answer: A) => void; readonly reject: (err: unknown) => void };
  let waiting: Waiting[] = [];
  const send = (): void => {
    const all = waiting;
    waiting = [];
    for (let i = 0; i < all.length; i += atMost) {
      const some = all.slice(i, i + atMost);
      void (async () => {
        const answers = await ask(some.map((w) => w.question));
        if (answers.length !== some.length) throw new Error(`${some.length} questions and ${answers.length} answers`);
        for (const [n, answer] of answers.entries()) some[n]?.resolve(answer);
      })().catch((err: unknown) => some.forEach((w) => w.reject(err)));
    }
  };
  return (question) =>
    new Promise<A>((resolve, reject) => {
      // After every answer that has arrived by now was dealt with, so that whoever goes on from there is in it as well.
      if (waiting.length === 0) setImmediate(send);
      waiting.push({ question, resolve, reject });
    });
}
