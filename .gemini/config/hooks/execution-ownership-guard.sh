#!/bin/sh
set -eu

if ! command -v jq >/dev/null 2>&1; then
  PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
  export PATH
  command -v jq >/dev/null 2>&1 || { printf '{}\n'; exit 0; }
fi

meta=$(jq -r '[(.terminationReason // ""), ((.continuationActive // false) | tostring), (.transcriptPath // "")] | join("\n")' 2>/dev/null) || { printf '{}\n'; exit 0; }

nl='
'
term_reason="${meta%%"$nl"*}"
rest="${meta#*"$nl"}"
cont_active="${rest%%"$nl"*}"
transcript_path="${rest#*"$nl"}"

if [ "$term_reason" != "NO_TOOL_CALL" ] || [ "$cont_active" = "true" ] || [ -z "$transcript_path" ] || [ ! -r "$transcript_path" ]; then
  printf '{}\n'
  exit 0
fi

decision=$(tail -n 200 "$transcript_path" 2>/dev/null | jq -Rsc '
  def delegation_re:
    "\\b(human(-only)?[- ]gate(d|s)?|you([\u0027\u2019]ll)?[[:space:]]+need[[:space:]]+to[[:space:]]+(run|open|click|sign[[:space:]]+in|log[[:space:]]+in|create|upload|toggle|set[[:space:]]+up|configure)|manual(ly)?[[:space:]]+(steps?|actions?|run|open|click|upload|create|toggle)|please[[:space:]]+run|copy(-|[[:space:]]+and[[:space:]]+)paste|requires[[:space:]]+you[[:space:]]+to)\\b";
  def web_ui_re:
    "(https?://|\\b(browser|chrome|dashboard|portal|web[[:space:]]+ui|webpage|website|oauth|click|toggle|cloudflare|whop|glama|apify|stripe|github\\.com|web[[:space:]]+console|settings[[:space:]]+page|admin[[:space:]]+panel|on[[:space:]]+the[[:space:]]+(site|web|page))\\b)";
  def blocker_re:
    "(captcha|recaptcha|hcaptcha|turnstile|verify[[:space:]]+you[[:space:]]+are[[:space:]]+human|2fa|two[- ]factor|passkey|webauthn|\\botp\\b|\\bkyc\\b|payment|legal[[:space:]]+terms|terms[[:space:]]+of[[:space:]]+service|eneedauth|devtoolsactiveport[[:space:]]+is[[:space:]]+absent|\\b401\\b|\\b403\\b)";
  def passive_tools:
    ["read_file","list_dir","find_by_name","grep_search","view_file","view_file_outline","view_code_item","read_board","post_message","swarm_wait","swarm","schedule","manage_task"];

  (split("\n") | map(fromjson? // empty)) as $rows |
  ($rows | to_entries | map(select(.value.type == "USER_INPUT")) | last | .key // -1) as $uidx |
  ($rows[($uidx + 1):]) as $turn |
  ($turn | map(select(.type == "PLANNER_RESPONSE" and ((.content // "") | length > 0))) | last | .content // "") as $final |
  ($final | test("(^|\\n)##[[:space:]]+(Do This Now|Need from you)\\b"; "i")) as $is_handoff |
  ($final | split("\n") | map(gsub("^[[:space:]]+|[[:space:]]+$"; "")) | map(select(length > 0))) as $nonempty |
  ($nonempty | map(select(test("^[0-9]+\\.[[:space:]]"))) | any(length > 100)) as $long_step |
  if $is_handoff and (($nonempty | length) > 10 or $long_step or ($final | test("(^|\\n)##[[:space:]]+Need from you\\b"; "i"))) then
    {
      decision: "continue",
      reason: "Handoff clarity guard: use `## Do This Now` with short bold numbered steps (<= 100 chars each, bare URL on its own line with no trailing punctuation), a `---` divider, and at most 2 plain-English lines (`**Why:**`, `**Status:**`), totaling <= 10 non-empty lines with no jargon/hashes/wall-of-text bullets."
    }
  elif ($final | test(delegation_re; "i")) | not then
    {}
  else
    ($turn | map(select(.type == "PLANNER_RESPONSE") | (.tool_calls // [])) | add // []) as $tcs |
    ($tcs | any((.name // "") as $n | ($n != "") and ((passive_tools | index($n)) == null))) as $ran_exec |
    ($tcs | any(
      ((.name // "") | test("^browser_")) or
      (((.name // "") == "run_command") and (((.args.CommandLine // .args.command // "") | tostring) | test("(^|[^a-z0-9_])(agent-browser|chrome-devtools)"; "i")))
    )) as $ran_browser |
    ($turn | map(
      select(.type == "GENERIC") |
      (.content // "") |
      select((test("Completed At: [^\\n]+\\nShowing lines [0-9]") | not) and (contains("{\"messages\":[") | not) and (contains("{\"status\":\"posted\"") | not))
    ) | join("\n")) as $outputs |
    ($outputs | test(blocker_re; "i")) as $has_blocker |
    ($final | test(web_ui_re; "i")) as $needs_web |
    if ($ran_exec and $has_blocker and (($needs_web | not) or $ran_browser)) then
      {}
    elif ($needs_web and ($ran_browser | not)) then
      {
        decision: "continue",
        reason: "Execution-ownership guard: your response delegates a web/UI step or claims a human gate without running Tier-1 headless agent-browser or chrome-devtools in this turn. Execute the task yourself (Tier 0 API/CLI -> Tier 1 headless agent-browser with Agent-Secrets -> Tier 3 chrome-bridge 1-key force_ask if live) and stop only after empirically observing a concrete terminal blocker (CAPTCHA/Turnstile/2FA/passkey/OTP/KYC/payment/legal terms/401/403)."
      }
    else
      {
        decision: "continue",
        reason: "Execution-ownership guard: your response delegates manual steps or claims a human gate without empirical proof of exhaustion in this turn\u0027s tool outputs. Execute every doable step yourself (Tier 0 API/CLI/MCP/op-agent/SSH -> Tier 1 agent-browser -> Tier 3 chrome-bridge force_ask) and stop only after empirically observing a concrete terminal blocker (CAPTCHA/Turnstile/2FA/passkey/OTP/KYC/payment/legal terms/401/403/ENEEDAUTH/DevToolsActivePort is absent)."
      }
    end
  end
' 2>/dev/null) || { printf '{}\n'; exit 0; }

if [ -n "$decision" ]; then
  printf '%s\n' "$decision"
else
  printf '{}\n'
fi
