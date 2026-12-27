#!/bin/bash
# X10 app's own ruler (apps/customer/speed/time.mjs), both builds in turns: a first visit to the desk on a machine at a quarter of its speed, and at full speed.
set -e
npm install --no-save --prefix measure @playwright/test@1.57.0 >/dev/null
mkdir -p node_modules/@playwright && cp -r measure/node_modules/@playwright/test node_modules/@playwright/ && cp -r measure/node_modules/playwright measure/node_modules/playwright-core node_modules/
npx --prefix measure playwright install chromium >/dev/null 2>&1 || node node_modules/playwright/cli.js install chromium >/dev/null
T() { node apps/customer/speed-main/time.mjs --dist "$1" --only "$2" --runs 5 --unlit --line "$3" $4 $5 2>&1 | grep "^$2" | tr -s ' ' | cut -c1-200; }
node apps/customer/speed-main/time.mjs --dist dist/new --only 'laptop desk' --runs 1 --unlit --line 10,40 --slow 4 | head -40
for turn in 1 2 3 4 5; do for d in old new; do
  echo "RULER $d desk 10 slow: $(T dist/$d 'laptop desk' 10,40 --slow 4)"
  echo "RULER $d first visit 10 slow: $(T dist/$d 'laptop first visit' 10,40 --slow 4)"
done; done
for turn in 1 2 3; do for d in old new; do for line in 50,20 10,40 4,40; do
  echo "RULER $d desk $line: $(T dist/$d 'laptop desk' $line)"
done; done; done
