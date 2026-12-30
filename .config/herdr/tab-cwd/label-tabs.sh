#!/usr/bin/env bash
set -euo pipefail

bin="${HERDR_BIN_PATH:-}"
[[ -x "$bin" ]] || bin="$(command -v nerdr || command -v herdr)"
herdr=(perl -e 'alarm shift; exec @ARGV or die "$ARGV[0]: $!\n"' 2 "$bin")

exec 9<"$0"
perl -e 'alarm 2; flock STDIN, 2 or die "flock: $!\n"' <&9

"${herdr[@]}" api snapshot |
  jq --raw-output0 '
    .result.snapshot
    | (.panes | INDEX(.pane_id)) as $panes
    | (.layouts | INDEX(.tab_id)) as $layouts
    | .tabs[] as $tab
    | ($panes[$layouts[$tab.tab_id].focused_pane_id].cwd // empty | split("/") | map(select(. != "")) | last // "/") as $directory
    | $directory
    | select(. != $tab.label)
    | $tab.tab_id, .
  ' |
  xargs -0 -r -n 2 "${herdr[@]}" tab rename >/dev/null
