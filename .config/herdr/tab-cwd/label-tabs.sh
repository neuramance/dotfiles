#!/usr/bin/env bash
set -euo pipefail

herdr=(perl -e 'alarm shift; exec @ARGV or die "$ARGV[0]: $!\n"' 2 "$HERDR_BIN_PATH")

exec 9<"$0"
perl -e 'alarm 2; flock STDIN, 2 or die "flock: $!\n"' <&9

"${herdr[@]}" api snapshot |
  jq --raw-output0 '
    .result.snapshot
    | {blocked: "×", working: "◐", done: "✓", idle: "○", unknown: "·"} as $glyphs
    | (.panes | INDEX(.pane_id)) as $panes
    | (.layouts | INDEX(.tab_id)) as $layouts
    | foreach .tabs[] as $tab ({}; .[$tab.workspace_id] += 1; [$tab, .[$tab.workspace_id]])
    | . as [$tab, $position]
    | $glyphs[$tab.agent_status | if $tab.focused and . == "done" then "idle" else . end] as $glyph
    | ($panes[$layouts[$tab.tab_id].focused_pane_id].cwd // empty | split("/") | map(select(. != "")) | last // "/") as $directory
    | "\($glyph) \($position) \($directory)"
    | select(. != $tab.label)
    | $tab.tab_id, .
  ' |
  xargs -0 -r -n 2 "${herdr[@]}" tab rename >/dev/null
