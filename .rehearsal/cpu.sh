#!/bin/bash
# the processor score, one core and all of them. About 6 minutes. The full output stays in ~/gb/out.txt
set -uo pipefail
"$HOME/gb/Geekbench-6.7.1-Linux/geekbench6" > ~/gb/out.txt 2>&1; r=$?
l=$(grep -oE 'https?://browser\.geekbench\.com/v6/cpu/[0-9]+' ~/gb/out.txt | head -1)
if [ -z "$l" ]; then echo "no result link, ended with $r"; tail -25 ~/gb/out.txt; exit 1; fi
echo "$l"; h=$(curl -fsSL -m 30 -A 'Mozilla/5.0' "$l") || { echo "page did not load"; exit 1; }
n=$(tr '\n' ' ' <<<"$h" | grep -oE "class=['\"]score['\"]>[ ]*[0-9]+" | grep -oE '[0-9]+$' | head -2 | paste -sd' ' -)
[ -n "$n" ] && echo "one core / all cores: $n" || { echo "score not found on the page"; grep -iE -m5 -B1 -A1 'single-core score' <<<"$h" | cut -c1-200; exit 1; }
