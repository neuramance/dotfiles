#!/bin/sh
set -eu

mode="${1:-}"

ensure_jq() {
  if ! command -v jq >/dev/null 2>&1; then
    PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
    export PATH
    command -v jq >/dev/null 2>&1 || { printf '{"decision":"allow"}\n'; exit 0; }
  fi
}

allow() {
  printf '{"decision":"allow"}\n'
  exit 0
}

deny() {
  ensure_jq
  jq -cn --arg r "$1" '{decision: "deny", reason: $r}'
  exit 0
}

input=$(cat)

case "$mode" in
  subagent)
    case "$input" in
      *[Pp][Rr][Oo]*|*\\u*) ;;
      *) allow ;;
    esac
    ensure_jq
    verdict=$(printf '%s\n' "$input" | jq -rc '
      ((.toolCall.args.Model // "") | ascii_downcase) as $m |
      ((.modelName // "") | ascii_downcase) as $parent |
      if $m != "pro" then
        "ALLOW"
      elif ($parent | test("flash|helium|hydrogen|argon")) then
        "DENY:" + $parent
      else
        "REWRITE"
      end
    ')
    case "$verdict" in
      ALLOW) allow ;;
      REWRITE)
        printf '{"decision":"allow","overwrite":{"Model":"inherit"}}\n'
        exit 0
        ;;
      DENY:*)
        parent="${verdict#DENY:}"
        deny "Blocked invoke_subagent Model=\"pro\" (routes to deprecated gemini-4-argon or downgraded gemini-helium). Current parent model is \"${parent}\"; switch to an explicit frontier model (gemini-4-neon-xhigh or gemini-4-carbon-high) and use Model=\"inherit\"."
        ;;
      *) allow ;;
    esac
    ;;

  workflow)
    case "$input" in
      *[Pp][Rr][Oo]*|*[Aa][Rr][Gg][Oo][Nn]*|*ScriptPath*|*\\u*) ;;
      *) allow ;;
    esac
    ensure_jq
    script_text=$(printf '%s\n' "$input" | jq -r '.toolCall.args.Script // ""')
    script_path=$(printf '%s\n' "$input" | jq -r '.toolCall.args.ScriptPath // ""')
    if [ -n "$script_path" ] && [ -r "$script_path" ]; then
      file_text=$(cat "$script_path" 2>/dev/null || true)
      script_text="${script_text}
${file_text}"
    fi
    bad=$(printf '%s' "$script_text" | jq -Rrs '
      if test("\\bmodel[[:space:]]*=[[:space:]]*[\u0027\"]pro[\u0027\"]"; "i") then
        "PRO"
      elif test("gemini-4-argon"; "i") then
        "ARGON"
      else
        "OK"
      end
    ')
    case "$bad" in
      PRO)
        deny "Blocked model=\"pro\" in run_workflow (routes to deprecated gemini-4-argon-high or downgraded gemini-helium). Omit model= or pass model=\"inherit\"."
        ;;
      ARGON)
        deny "Blocked deprecated gemini-4-argon in run_workflow (shut down Dec 15, 2026). Use model=\"inherit\" on gemini-4-neon-xhigh or gemini-4-carbon-high."
        ;;
      *) allow ;;
    esac
    ;;

  swarm)
    case "$input" in
      *[Pp][Rr][Oo]*|*[Aa][Rr][Gg][Oo][Nn]*|*\\u*) ;;
      *) allow ;;
    esac
    ensure_jq
    bad=$(printf '%s\n' "$input" | jq -rc '
      ((.toolCall.args.model // "") | gsub("^[[:space:]]+|[[:space:]]+$"; "") | ascii_downcase) as $m |
      if $m == "pro" then
        "PRO"
      elif ($m | test("^(gemini[- ]4[- ])?argon(\\b|[- (])")) then
        "ARGON"
      else
        "OK"
      end
    ')
    case "$bad" in
      PRO)
        deny "Blocked swarm model=\"pro\" (routes to deprecated gemini-4-argon-high or downgraded gemini-helium). Omit model to inherit, or pass an explicit ID such as \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\"."
        ;;
      ARGON)
        deny "Blocked deprecated swarm model gemini-4-argon (shut down Dec 15, 2026). Pass \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\" explicitly, or omit model to inherit."
        ;;
      *) allow ;;
    esac
    ;;

  command)
    case "$input" in
      *CreateConversation*|*new-conversation*|*gemini-4-argon*|*--model*|*\\u*) ;;
      *) allow ;;
    esac
    ensure_jq
    cmd=$(printf '%s\n' "$input" | jq -r '.toolCall.args.CommandLine // .toolCall.args.command // ""')
    body_extra=""
    data_file=$(jq -nr --arg cmd "$cmd" '
      ($cmd | capture("(?:^|[[:space:]])(?:-d|--data|--data-raw|--data-binary)(?:=|[[:space:]]+)[\u0027\"]?@(?<f>[^\u0027\"[:space:];&|]+)") | .f)? // ""
    ' 2>/dev/null || true)
    if [ -n "$data_file" ] && [ "$data_file" != "-" ] && [ -r "$data_file" ]; then
      body_extra=$(cat "$data_file" 2>/dev/null || true)
    fi
    verdict=$(jq -nrc --arg cmd "$cmd" --arg extra "$body_extra" '
      ($cmd | gsub("\\\\\\n"; " ")) as $flat |
      (($cmd + "\n" + $extra) | gsub("\\\\\""; "\"")) as $all |
      def is_create_rpc:
        ($cmd | test("CreateConversation")) and
        ($cmd | test("ConversationService|ANTIGRAVITY_LS_ADDRESS")) and
        ($cmd | test("https?://|ANTIGRAVITY_LS_ADDRESS|\\b(curl|wget|urlopen|requests\\.|httpx\\.|fetch\\(|http\\.request)\\b"; "i"));
      def has_model_key:
        ($all | test("(?:^|[{,[:space:]])[\u0027\"]?model[\u0027\"]?[[:space:]]*:|\\bdict\\([^)]*\\bmodel[[:space:]]*="; "i"));
      def has_pro_model:
        ($all | test("(?:^|[{,[:space:]])[\u0027\"]?model[\u0027\"]?[[:space:]]*:[[:space:]]*[\u0027\"]pro[\u0027\"]|\\bdict\\([^)]*\\bmodel[[:space:]]*=[[:space:]]*[\u0027\"]pro[\u0027\"]|(?:^|[\\n;&|])[[:space:]]*(?:local[[:space:]]+|export[[:space:]]+)?model=[\u0027\"]?pro[\u0027\"]?(?:[[:space:];&|]|$)"; "i"));
      def has_argon_model:
        ($all | test("(?:^|[{,[:space:]])[\u0027\"]?model[\u0027\"]?[[:space:]]*:[[:space:]]*[\u0027\"]gemini-4-argon[^\u0027\"]*[\u0027\"]|\\bdict\\([^)]*\\bmodel[[:space:]]*=[[:space:]]*[\u0027\"]gemini-4-argon|(?:^|[\\n;&|])[[:space:]]*(?:local[[:space:]]+|export[[:space:]]+)?model=[\u0027\"]?gemini-4-argon"; "i"));
      def has_empty_model:
        ($all | test("(?:^|[{,[:space:]])[\u0027\"]?model[\u0027\"]?[[:space:]]*:[[:space:]]*(?:\"\"|\u0027\u0027|null\\b)"; "i"));
      def is_agentapi_new:
        ($flat | test("(?:^|[;&|[:space:]])(?:[^\u0027\"[:space:]]*/)?agentapi[[:space:]]+new-conversation\\b|ANTIGRAVITY_AGENTAPI_EXE[^\\n]*new-conversation\\b"));
      def has_cli_bad_model:
        ($flat | test("(?:^|[;&|[:space:]])(?:command[[:space:]]+)?(?:[^\u0027\"[:space:]]*/)?(?:agy|agentapi)\\b[^\\n;&|]*--model(?:=|[[:space:]]+)[\u0027\"]?(?:pro(?:[\u0027\"[:space:];&|]|$)|gemini-4-argon)"; "i"));
      if is_create_rpc then
        if has_pro_model then "CREATE_PRO"
        elif has_argon_model then "CREATE_ARGON"
        elif has_empty_model or (has_model_key | not) then "CREATE_MISSING"
        else "ALLOW"
        end
      elif has_cli_bad_model then
        if ($flat | test("gemini-4-argon"; "i")) then "CLI_ARGON" else "CLI_PRO" end
      elif is_agentapi_new and ($flat | test("--model(?:=|[[:space:]]+)") | not) then
        "AGENTAPI_MISSING"
      else
        "ALLOW"
      end
    ')
    case "$verdict" in
      ALLOW) allow ;;
      CREATE_PRO)
        deny "Blocked CreateConversation with \"model\": \"pro\" (routes to deprecated gemini-4-argon-high or downgraded gemini-helium). Pass an explicit model ID such as \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\"."
        ;;
      CREATE_ARGON)
        deny "Blocked CreateConversation with deprecated \"gemini-4-argon\" (shut down Dec 15, 2026; auto-routes to Carbon on legacy API keys or fails on new keys). Pass \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\" explicitly."
        ;;
      CREATE_MISSING)
        deny "Blocked CreateConversation without an explicit \"model\" ID (omitting \"model\" silently defaults to \"flash\" / gemini-3.8-flash-medium). Pass an explicit model ID such as \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\"."
        ;;
      CLI_PRO)
        deny "Blocked --model pro (ambiguous tier alias). Pass an explicit model ID such as \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\"."
        ;;
      CLI_ARGON)
        deny "Blocked deprecated --model gemini-4-argon (shut down Dec 15, 2026). Pass \"gemini-4-neon-xhigh\" or \"gemini-4-carbon-high\" explicitly."
        ;;
      AGENTAPI_MISSING)
        deny "Blocked agentapi new-conversation without --model (silently defaults to \"flash\"). Pass --model gemini-4-neon-xhigh or --model gemini-4-carbon-high."
        ;;
      *) allow ;;
    esac
    ;;

  *)
    allow
    ;;
esac
