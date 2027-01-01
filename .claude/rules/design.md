---
paths:
  - 'apps/**'
  - 'packages/ui/**'
---

# The look is chosen

The owner picked it from 23 to 25 December 2026 (project-state decision PR #5736). What he picked and threw out, with pictures, is in the private project-state: `gh api repos/INTAFACED/project-state/contents/design/new-look/README.md -H 'Accept: application/vnd.github.raw'`. His newest words there win over this page and over the code. **A new screen looks like the finished ones of its product.** Open one beside it, and build from the same parts and styles. For something new, `node tooling/features/feature.mjs "<name>"` names the nearest file for the desktop and for the phone.

| In `apps/customer/src/next/`    | The desk                                                                                                                                 | The rest of the desktop                                                       | The phone                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Folder, and the class around it | `ui/desk/`, `.summit`                                                                                                                    | `ui/glass/`, `.glass`                                                         | `ui/phone/`, `.ph`                                          |
| Looks like                      | near-black panels, dense and flat, charts first                                                                                          | dark liquid glass over a moving, almost black background                      | the same glass, for one thumb                               |
| Its values and styles           | `look/tokens.css`, `look/controls.css`, `desk.css`                                                                                       | `glass.css`, `ui/press.css`, `primary.css`                                    | `phone.css`, `ui/press.css`, `ui/glass/primary.css`         |
| Its parts                       | `look/index.tsx`, `parts/`                                                                                                               | `parts.tsx`, `stage-parts.tsx`, `pool.tsx` (`Pane`)                           | `sheet.tsx`, `forms.tsx`, `pool.tsx` (`Pane`)               |
| Letters                         | Inter 12, small 11, headings 13; rows of 24                                                                                              | 34, 15, 12.5, 11                                                              | 34, 16, 13, 11 to 12; anything pressed is 44 high or more   |
| Colour                          | green up, red down, gold for a stop                                                                                                      | white in four strengths; colour only for gain, loss and "you are needed"      | as on the rest of the desktop                               |
| The one main button             | at the foot of the order box: `.cta` with the side's colour in its letters, a faint tint and a thin line, "Review · …" and the Enter key | clear dark glass with a brighter rim (`primary.css`), at the foot of its form | the same glass, `GoBar`, at the foot of the sheet: "Review" |
| The yes in the review           | flat like the ticket's: `.primary.long`, `.primary.short`                                                                                | held: "Hold to buy …"                                                         | held: "Hold to buy …"                                       |

- **No glass button anywhere on the desk.** Every window's main button is `button.primary` from `desk.css`: flat, in plain letters, a side's colour, or red with `.danger`. `ui/desk/look/flat.test.ts` fails on a glass one.
- **Every other button** is flat with one hairline. Never white, solid green, big or 3D. No glass lies on glass.
- **Thrown out:** big text, glow, 3D, empty screens and yellow in any room. Nothing moves unless something really happened. The desk keeps its gold stop line; he has not judged that yet.
- **Rooms that both sizes share** (`ui/rooms/`, `ui/columns/`, `ui/you/`) hold the content once, with a `laptop.tsx` and a `phone.tsx` where the layout differs.
- **Words:** the trading terms in [words.md](../../docs/agents/words.md): a stop is "Stop loss", never "auto-sell" or "auto-close" (`base/stop-words.ts` still says so and is being rewritten); typing "stop" finds it. An order leaves through "Review". No screen calls itself a test, a preview, practice or play money.

How it is built and seen:

- **Build it in `apps/customer/src/next/`,** not in `features/`. [Its page](../../apps/customer/src/next/AGENTS.md) says what a screen may import and how it reaches the beta.
- **Design and everything visual runs on extra high, never below high,** helpers too (project-state decision PR #5479).
- **It has to be right on the owner's two screens** when he opens it, not in pictures before every push. At full size they are 1710 × 1107 at double sharpness, about 980 high inside the browser, and 5120 × 1440 at single sharpness.
- **See it run:** the preview link opens a pushed branch on the beta in about a minute (project-state's `product/BETA.md`). Only a change to a service needs more: `pnpm local:stack verify launch` starts a test stack. `pnpm local:stack verify look <path>` then takes a picture. CI's pictures, one for each step that opened a page, are in the Real-app journeys run's artifacts (`real-app-journeys-pictures-<n>`).
- **Fixed for good:** the logo and the wordmark, the three metal wallet cards, dark only, and no "TEST" label.

What holds in any look:

- **Text can be read:** enough contrast, and it still fits when it is long, enlarged or written from right to left (use start and end, never left and right).
- **Everything works from the keyboard,** and you can see where the focus is.
- **States are honest.** Loading, unknown and failed each say so, and are never shown as zero. Refusals come from the one catalogue.
- **Amounts are exact,** and never cut off without saying so.
