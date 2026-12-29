#!/bin/sh
# Two lanes: more at once makes them slower, not faster, on a 4-core Mac.
cd "$(dirname "$0")/.." || exit 1
out=$(mktemp -d)
(node test/api.mjs >"$out/1" 2>&1; echo $? >"$out/1c"; node test/claude.mjs >"$out/4" 2>&1; echo $? >"$out/4c") &
(node test/page.mjs >"$out/3" 2>&1; echo $? >"$out/3c"; node test/access.mjs >"$out/2" 2>&1; echo $? >"$out/2c") &
wait
cat "$out/1" "$out/2" "$out/3" "$out/4"; ok=$(cat "$out"/?c | sort -u); rm -r "$out"; [ "$ok" = 0 ]
