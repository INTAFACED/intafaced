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
- **`recording.txt`** holds what the services answered to those steps, for a TEST person with three trades, a waiting order and a closed trade. It is
  JSON to read, a long list of the same kind of thing as a table: its names once, then a row for each. `record.mjs` turns every address, hash, order,
  id, name and mail in it into a number, leaves out what a field called token, secret, ticket, password or signature holds, and refuses to write a file in
  which it still finds an address, a mail, a person's id, a network address or a long run of letters and digits as keys have. That finds what has such a
  shape and nothing else, so read the difference before you push a new one. A new step, or a question the services answer in a new form, needs one:
  put `await (await import(process.cwd() + '/apps/customer/speed/record.walk.mjs')).make({ t, page, home, kit, print });` into a file and give it to
  `node tooling/walk/walk.mjs run <file> --branch <pushed branch> --into <folder>`, about 8 minutes on GitHub's machine.
  What the ruler prints under "not in the recording" got a 404.
- **`time.mjs`** is a report and never a check: where a first visit's time goes (download, reading the code, running, drawing, waiting for answers), on a
  line and a processor of your choice. It serves over HTTP/2 as the real server does, with a key it makes for the one run (`openssl`). `--presses` says how long each press takes instead, `--again` how long the second visit of the same browser takes (with
  `--updated` after a new version of every file), `--files` lists what was loaded and when, `--profile` writes a file for Chrome's flame chart. A
  machine without a graphics chip paints the glass with its processor, so its times look longer than a person's: `--unlit` leaves that painting out.
- **`pictures.mjs`** `<before> <after>` compares the pictures that `--pictures` wrote and says where a point differs. The liquid behind Home and the phone
  moves by itself, so it stays out of them; with `--liquid` it is in, for the eye.
- **`charts.mjs`** is about the charts alone: how busy the browser is with 16 of them, three indicators on each and ten prices a second, and with one of
  them pulled along. It compares two bundles in turns on the thread's own clock, and the pictures they draw. On a quiet machine two runs of the same
  bundle differ by half a percent.
- **`desk.mjs`** is about the whole desk while the market runs: 8 and 16 charts, prices, candles, trades and the book coming in, a hand that drags and
  zooms. It says how busy the page is, how much work that was, how many frames came and how long the slowest took. `--dist` twice compares two builds in
  turn, `--size 5120x1440x1` is the widest screen, `--feed storm` the hardest market, and `--where` says which work it is and, in a build with maps, whose.
  It needs a computer with a graphics chip and a screen of its own to measure on: a busy machine moves **busy** by 5 points and more from run to run, and
  **work**, which counts instructions, by a few hundredths, as long as it keeps up with the frames. Below fifty a second it says so: then measure again later. So compare two builds there and never two days. It tells, and stops nobody.
- **`replay.mjs`** serves the build and the recorded answers, `livePrices` the recorded prices, one message at a time.

## Timing actions

`node apps/customer/speed/time.mjs --presses --runs 1 --unlit` uses the settled case. Repeat with `--case first-visible` to press the first
visible target without waiting for the screen's words or the three-second settling time. Each later action follows the previous result.
With `--case live` the recording sends the next price messages at each press. A missing feed is a failure. Use `--only 'phone home'`,
`--only 'laptop home'` or `--only 'laptop desk'` to isolate a sequence.

Both columns start at the first pointer or key event; where several letters are typed in a row, at the last of them. **answers** is the first frame
showing the expected change. A sheet on the phone that slides away answers when it is seen leaving, and the page behind it stands when it is gone. **stands** requires the
destination's own content and controls. For example the main chart, selected interval, ticket and four recorded candle prices have to agree.
The frame times are estimates sampled after a rendering opportunity. They do not measure physical display latency. A row with any failed run
shows the individual outcomes instead of medians. A response followed by “never ready” retains its response time for diagnosis only.
The recording contains no trading permission. The close action stops at its review.

## Styles that cost every press

Two kinds of rule make the browser style a whole page anew, 8 to 13 ms for 600 elements, whenever anything is put in or taken out:

- **`:has()` on what holds the page** (`html`, `.ph`, `.glass`, `.summit`). Say it there with a `data-` attribute instead. Where `:has()` stands lower
  down, what follows it has to name a class or a tag: the browser keeps one list for all of them, and one `:has(…) > *` turns that list into "everything".
- **A sibling without a name**, as in `* + *`. `> :where(:not(:first-child))` means the same and weighs the same.
