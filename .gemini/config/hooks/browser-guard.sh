#!/bin/sh
set -eu
exec jq -c --arg mode "${1:-}" '
  (.toolCall.args.CommandLine // "") as $cmd |
  (.lastUserInput // "") as $user |
  ($user | test("(^|[[:space:]])/browser\\b|chrome[- ]bridge|macbook.{0,30}chrome|use (my|live) (google )?chrome|watch live|in my chrome"; "i")) as $explicit |
  "Blocked MacBook Chrome tunnel (last-resort only). Use faster i9 tiers first: (0) API/CLI/gh/curl or `agent-browser read <url>` (~180ms, zero browser), (1) headless `agent-browser` on i9 with `batch --bail`, `snapshot -i -c`, `diff snapshot`, `webmcp`, `flow` (~150-350ms; delegate >2 steps to a `flash` subagent), (2) headless `chrome-devtools` on i9 for Lighthouse/traces. Only ask the user for MacBook Chrome if strictly blocked by a personal session not in Agent-Secrets, CAPTCHA, passkey, or KYC." as $redirect |
  if $mode == "browser" then
    if $explicit then
      {decision: "force_ask", reason: "Confirm attaching to MacBook Google Chrome tunnel (last-resort only)."}
    else
      {decision: "deny", reason: $redirect}
    end
  elif ($cmd | test("agent-browser[^\\n;&|]*--auto-connect"; "i")) then
    {decision: "deny", reason: "Blocked `agent-browser --auto-connect` (upstream bug #2947 against live user Chrome). Use headless `agent-browser` on i9, or `chrome-devtools start --autoConnect` only when the user explicitly requests MacBook Chrome."}
  elif ($cmd | test("chrome-devtools[^\\n;&|]*--auto-?connect|(--cdp|--browser-?url|ws://|http://)[^\\n;&|]{0,40}(127\\.0\\.0\\.1|localhost):9222|\\b--cdp[=[:space:]]+9222\\b"; "i")) then
    if $explicit then
      {decision: "force_ask", reason: "Confirm attaching to MacBook Google Chrome tunnel over chrome-bridge (127.0.0.1:9222)."}
    else
      {decision: "deny", reason: $redirect}
    end
  else
    {decision: "allow"}
  end
'
