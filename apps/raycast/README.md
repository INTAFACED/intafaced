# Ask from anywhere: am I safe?

A [Raycast](https://www.raycast.com) extension for Mac and Windows. Somebody presses their Raycast key, types "safe" and reads one sentence: no, why and what to do, or what is at stake if all is well. No chart and no app opens.

| Ask                                   | Answer                                                              |
| ------------------------------------- | ------------------------------------------------------------------- |
| Am I Safe?                            | No and why, what is at stake if all is well, or "I can’t tell"      |
| What Can Hurt Me?                     | What could cost money right now, the worst first                    |
| What Do I Have?                       | The money there to the cent, rounded down, and the open trades      |
| The card at the top of Raycast        | The first answer with the time it was true, on Mac and Windows      |
| The sign in the menu bar (only a Mac) | A circle, a warning sign when a trade needs you, or a question mark |

`src/look.ts` is the one way to an account: it reads what everybody can see about the pasted address at the real exchange, once, and closes the line.

## What holds

- **It only reads, one host and one address.** `tooling/ci/boundary-scan.mjs` (rules `R-reader` and `R-asker`) lets that one file open the reader and refuses an order, a signature, another host or an address nobody entered. `src/look.test.ts` checks every message on the wire, and `src/bundle.test.ts` everything that comes along in the built commands.
- **It knows one thing about a person:** the public address they pasted, kept on their computer and sent to nobody but the exchange. A private key or secret words are refused before anything is written (`src/keep.ts`).
- **It asks little.** The exchange counts what one internet address asks, 1,200 a minute, and a home shares that. A look costs about 22, about 122 if the last one was more than five minutes ago, and about 211 the first time. It never asks more than 200 in a minute, or 220 when an address is new (`src/notes.ts`). After the exchange refused, it waits for a person to ask again. Somebody with trades on several market lists needs more than one minute's share the first time: it says "One moment" and goes on by itself. Of several trades without a stop it names the one whose own worst day would cost most. The first look has room for one of those histories at most. `src/engine/compare.ts` asks for the one that is most likely to be named, and stops once none of the rest can change the answer. Until then one line under the answer says how many trades are compared.
- **It has no rules of its own.** `src/engine/` turns a public account into the shape the app's functions take (`next/night/`, `next/live/risk/dangers.ts`), and `src/engine/agrees.test.ts` compares both on recorded and made-up accounts.
- **Never a yes from something unread.** An answer that fails takes the place of the one before it, and each says when it was true.
- **It says what it can't see:** safe money and bills are in the app, and beta accounts can't be shown here.

## Try it

`pnpm --filter intafaced-answers into-raycast` puts it into the Raycast on this computer. `ray:build` only builds it, and `ray:lint` asks Raycast whether the author in `package.json` exists.
