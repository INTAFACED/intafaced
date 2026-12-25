# Ask from anywhere: am I safe?

A [Raycast](https://www.raycast.com) extension for Mac and Windows. Somebody presses their Raycast key, types "safe" and reads one sentence: yes or no, why, and what to do. No chart and no app opens.

| Ask                                   | Answer                                                              |
| ------------------------------------- | ------------------------------------------------------------------- |
| Am I Safe?                            | Yes, no or "I can’t tell", why, and what to do                      |
| What Can Hurt Me?                     | What could cost money right now, the worst first                    |
| What Do I Have?                       | The money there to the cent, rounded down, and the open trades      |
| The card at the top of Raycast        | The first answer with the time it was true, on Mac and Windows      |
| The sign in the menu bar (only a Mac) | A circle, a warning sign when a trade needs you, or a question mark |

**It can't read an account yet.** `src/look.ts` holds no reader, so every screen says "I can’t tell". The one way to an account needs the owner's yes and a change to `tooling/ci/boundary-scan.mjs`.

## What holds

- **It only reads.** `src/bundle.test.ts` builds every command and fails if anything comes along that could sign, trade, hold a session or open a connection.
- **It knows one thing about a person:** the public address they pasted, kept on their computer. A private key or secret words are refused before anything is written (`src/keep.ts`).
- **It has no rules of its own.** `src/engine/` turns a public account into the shape the app's functions take (`next/night/`, `next/live/risk/dangers.ts`), and `src/engine/agrees.test.ts` compares both on recorded and made-up accounts.
- **Never a yes from something unread.** An answer that fails takes the place of the one before it, and each says when it was true.
- **It says what it can't see:** safe money and bills are in the app, and beta accounts can't be shown here.

`src/engine/safe.ts` stays only until the app's own `answerQuestion` (`next/base/command/questions.ts`) is on main.

## Try it

`pnpm --filter intafaced-answers into-raycast` puts it into the Raycast on this computer. `ray:build` only builds it, and `ray:lint` asks Raycast whether the author in `package.json` exists.
