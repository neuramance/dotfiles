#!/usr/bin/env bash
set -euo pipefail
shopt -s extglob

ensure_only=0
agy_hook=""
owner=0

if [[ ${1:-} == --ensure ]]; then
  ensure_only=1
  wd=$2
  owner=$3
  noop() { exit 0; }
else
  input=$(cat)
  agy_hook=$(jq -r '.hookEventName // empty' <<<"$input")
  noop() { [[ -n $agy_hook ]] && printf '{}\n'; exit 0; }
  [[ -z $(jq -r '.agent_id // empty' <<<"$input") ]] || noop
  wd=$(jq -r '.cwd // empty' <<<"$input")
  wd=${wd:-$PWD}
fi

emit() {
  (( ensure_only )) && exit 0
  if [[ -n $agy_hook ]]; then
    jq -nc --arg m "$1" '{injectSteps:[{systemMessage:{systemMessage:$m}}]}'
  else
    printf '%s\n' "$1"
  fi
}

command -v systemd-run >/dev/null 2>&1 || noop
[[ $wd == */.claude/worktrees/* ]] || noop

main=${wd%%/.claude/worktrees/*}
rest=${wd#"$main"/.claude/worktrees/}
name=${rest%%/*}
root=$main/.claude/worktrees/$name
unit=dev-server-${main##*/}-$name
companion=dev-companion-${main##*/}.service
wants=()
systemctl --user cat "$companion" >/dev/null 2>&1 && wants=(--property=Wants="$companion")

jq -e '.scripts.dev and ((.packageManager // "") | startswith("pnpm"))' "$root/package.json" >/dev/null 2>&1 || noop

if systemctl --user is-active --quiet "$unit"; then
  url=$(systemctl --user show --property=Description --value "$unit")
else
  if (( owner == 0 )); then
    owner=$PPID
    while ((owner > 1)) && [[ -r /proc/$owner/comm && $(</proc/"$owner"/comm) != @(claude|agy) ]]; do
      owner=$(($(ps -o ppid= -p "$owner" 2>/dev/null || echo 0)))
    done
    if ((owner <= 1)); then
      emit "Dev server not started: this hook has no claude or agy ancestor process to bind its lifetime to."
      exit 0
    fi
  fi

  listening=$(ss -Htln | awk '{sub(/.*:/, "", $4); print $4}')
  offset=$(($(cksum <<<"$unit" | cut -d' ' -f1) % 100))
  port=
  for step in {0..99}; do
    candidate=$((3000 + (offset + step) % 100))
    if ! grep -qx "$candidate" <<<"$listening"; then
      port=$candidate
      break
    fi
  done
  if [[ -z $port ]]; then
    emit "Dev server not started: every port from 3000 to 3099 is in use."
    exit 0
  fi

  url=http://$name.localhost:$port
  systemctl --user stop "$unit" 2>/dev/null || true
  systemd-run --user --quiet --collect --unit="$unit" --description="$url" \
    --working-directory="$root" --setenv=PATH="$PATH" "${wants[@]}" \
    bash -c '{ pnpm install --frozen-lockfile && pnpm dev -p "$1" -H 127.0.0.1; } & tail --pid="$2" -f /dev/null & wait -n' \
    "$unit" "$port" "$owner"
fi

(( ensure_only )) && exit 0

msg="This worktree's dev server is $url, shown in the status line: systemd user unit $unit, which runs \`pnpm install --frozen-lockfile\` and then \`pnpm dev\` on loopback and stops when this session exits. Never run either yourself or start another server, and never stop a server with \`pkill\` or \`killall\` by name: that stops every session's servers on this machine; stop a server you started by its own PID or unit. It may still be installing or compiling: before using it, wait until \`curl -sf -m 5 -o /dev/null $url\` succeeds. Its log is \`journalctl --user -u $unit\`."
if ((${#wants[@]})) && [[ $(systemctl --user show --property=Wants --value "$unit") == *"$companion"* ]]; then
  msg+=$'\n'"It runs beside $companion, $(systemctl --user show --property=Description --value "$companion"). If a page that should read production reads the local database instead, $companion's log (\`journalctl --user -u $companion\`) says why; an expired OneLogin session is renewed only by the user, with \`! pnpm aws login\`, and production returns within 5 minutes of it."
fi
emit "$msg"
