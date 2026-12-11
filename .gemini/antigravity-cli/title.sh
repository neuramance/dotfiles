#!/usr/bin/env bash
jq -r '
  (
    if (.tool_confirmation_pending == true)
       or (.agent_state == "reviewing")
       or (.agent_state == "authenticating")
       or ((.subagents // []) | any(.status == "waiting")) then "◐"
    elif (.agent_state == "working")
         or (.agent_state == "tool_use")
         or (.agent_state == "initializing")
         or ((.subagents // []) | any(.status == "running"))
         or ((.task_count // 0) > 0) then "⠋"
    else "✳"
    end
  ) as $glyph
  | ((.conversation_title // "") | tostring | gsub("[\\r\\n\\t]+"; " ") | gsub("^ +| +$"; "")) as $title
  | if $title != "" then "\($glyph) \($title)" else $glyph end
' 2>/dev/null || true
