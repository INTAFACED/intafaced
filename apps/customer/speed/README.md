# The speed ruler

Counts what the app asks of a person's browser: what it loads, how often it draws and lays out, and how many of its functions run, until each screen
stands, for each press and for each second of live prices, on a computer and on a phone. It counts and doesn't time: the page's clock moves one frame at
a time and every answer comes from a recording, in a fixed order. So a busy machine and a quiet one say the same, and two builds are compared on the same
money, prices and moment.

```sh
pnpm turbo run build --filter=@intafaced/customer          # about a minute the first time
node apps/customer/speed/ruler.mjs --json before.json --pictures before   # on main
node apps/customer/speed/ruler.mjs --against before.json --pictures after # on your change
node apps/customer/speed/ruler.mjs --only 'phone home' --runs 3           # one screen, three times: says where two runs differ
```

- **`screens.mjs`** is the list of screens and presses. A new walk (an order, a stop, an alert) is a few lines there.
- **`recording.json.br`** holds what the services answered to those steps, for a TEST person with three trades, a waiting order and a closed trade.
  `node apps/customer/speed/replay.mjs` prints it. It names nobody: `record.mjs` turns every address, hash, id, name and mail into a number and refuses
  to write a file in which one is left. A new step, or a question the services answer in a new form, needs a new one:
  `node tooling/walk/walk.mjs run apps/customer/speed/record.walk.js --branch <pushed branch> --into <folder>`, about 8 minutes on GitHub's machine.
  What the ruler prints under "not in the recording" got a 404.
- **`time.mjs`** is a report and never a check: where a first visit's time goes (download, reading the code, running, drawing, waiting for answers), on a
  line and a processor of your choice. `--presses` says how long each press takes instead, `--files` lists what was loaded and when, `--profile` writes a
  file for Chrome's flame chart. A machine
  without a graphics chip paints the glass with its processor, so its times look longer than a person's: `--unlit` leaves that painting out.
- **`pictures.mjs`** `<before> <after>` compares the pictures that `--pictures` wrote and says where a point differs. The liquid behind Home and the phone
  moves by itself, so it stays out of them; with `--liquid` it is in, for the eye.
- **`replay.mjs`** serves the build and the recorded answers, `livePrices` the recorded prices, one message at a time.
