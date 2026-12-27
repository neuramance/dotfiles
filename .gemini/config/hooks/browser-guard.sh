#!/bin/sh
set -eu
mode="${1:-}"
redirect="Blocked MacBook Chrome tunnel (last-resort only). Use faster i9 tiers first: (0) API/CLI/gh/curl or \`agent-browser read <url>\` (~180ms, zero browser), (1) headless \`agent-browser\` on i9 with \`batch --bail\`, \`snapshot -i -c\`, \`diff snapshot\`, \`webmcp\`, \`flow\` (~150-350ms; delegate >2 steps to a \`flash\` subagent), (2) headless \`chrome-devtools\` on i9 for Lighthouse/traces. Only escalate to MacBook Chrome after Tier 1 is blocked by a personal session not in Agent-Secrets, CAPTCHA, passkey, or KYC."
absent="Blocked MacBook Chrome bridge: ~/.config/google-chrome/DevToolsActivePort is absent (chrome-bridge is not connected). Reconnect chrome-bridge on MacBook or continue with headless agent-browser on i9."

check_bridge_state() {
  bridge_live=0
  [ -s "${HOME}/.config/google-chrome/DevToolsActivePort" ] && bridge_live=1
  recent_headless=0
  stamp="${HOME}/.cache/agent-browser/tmp/.last-run"
  if [ -e "$stamp" ]; then
    mtime=$(stat -c %Y "$stamp" 2>/dev/null || stat -f %m "$stamp" 2>/dev/null || printf 0)
    now=$(date +%s)
    age=$((now - mtime))
    if [ "$age" -ge 0 ] && [ "$age" -le 600 ]; then
      recent_headless=1
    fi
  fi
}

emit_decision() {
  jq -cn --arg d "$1" --arg r "$2" '{decision: $d, reason: $r}'
}

if [ "$mode" = "browser" ]; then
  explicit=$(jq -r '(.lastUserInput // "") | if test("(^|[[:space:]])/browser\\b|chrome[- ]bridge|macbook.{0,30}chrome|use (my|live) (google )?chrome|watch live|in my chrome"; "i") then "1" else "0" end')
  check_bridge_state
  if [ "$explicit" = "1" ]; then
    emit_decision "force_ask" "Confirm explicit request to attach to MacBook Google Chrome tunnel."
  elif [ "$recent_headless" -eq 1 ] && [ "$bridge_live" -eq 1 ]; then
    emit_decision "force_ask" "Tier-1 headless agent-browser ran recently and chrome-bridge is live; confirm escalating to MacBook Google Chrome tunnel."
  elif [ "$recent_headless" -eq 1 ]; then
    emit_decision "deny" "$absent"
  else
    emit_decision "deny" "$redirect"
  fi
  exit 0
fi

input=$(cat)
case "$input" in
  *[Aa][Uu][Tt][Oo]*|*"9222"*|*\\u*) ;;
  *)
    printf '{"decision":"allow"}\n'
    exit 0
    ;;
esac

out=$(printf '%s\n' "$input" | jq -rc '
  (.toolCall.args.CommandLine // "") as $cmd |
  if ($cmd | test("agent-browser[^\\n;&|]*--auto-connect"; "i")) then
    "AUTOCONNECT"
  elif ($cmd | test("chrome-devtools[^\\n;&|]*--auto-?connect|(--cdp|--browser-?url|ws://|http://)[^\\n;&|]{0,40}(127\\.0\\.0\\.1|localhost):9222|(^|[[:space:]])--cdp[=[:space:]]+9222\\b"; "i")) then
    if ((.lastUserInput // "") | test("(^|[[:space:]])/browser\\b|chrome[- ]bridge|macbook.{0,30}chrome|use (my|live) (google )?chrome|watch live|in my chrome"; "i")) then
      "BRIDGE:1"
    else
      "BRIDGE:0"
    end
  else
    "ALLOW"
  end
')

case "$out" in
  ALLOW)
    printf '{"decision":"allow"}\n'
    ;;
  AUTOCONNECT)
    emit_decision "deny" "Blocked \`agent-browser --auto-connect\` (upstream bug #2947 against live user Chrome). Use headless \`agent-browser\` on i9, or \`chrome-devtools start --autoConnect\` when explicitly requested or after Tier-1 headless is blocked."
    ;;
  BRIDGE:1|BRIDGE:0)
    explicit="${out#BRIDGE:}"
    check_bridge_state
    if [ "$explicit" = "0" ] && [ "$recent_headless" -eq 0 ]; then
      emit_decision "deny" "$redirect"
    elif [ "$bridge_live" -eq 0 ]; then
      emit_decision "deny" "$absent"
    elif [ "$explicit" = "1" ]; then
      emit_decision "force_ask" "Confirm explicit request to attach to MacBook Google Chrome over chrome-bridge (127.0.0.1:9222)."
    else
      emit_decision "force_ask" "Tier-1 headless agent-browser ran recently and chrome-bridge is live; confirm escalating to MacBook Google Chrome over chrome-bridge (127.0.0.1:9222)."
    fi
    ;;
  *)
    exit 1
    ;;
esac
