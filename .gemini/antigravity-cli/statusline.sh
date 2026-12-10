#!/usr/bin/env bash
shopt -s extglob
readonly HOST=0 PLACE=1 BRANCH=2 SERVER=3 MODEL=4 CONTEXT=5
IFS=$'\x1f' read -r cwd model effort pct worktree width < <(jq -r '[
  .workspace.current_dir // .cwd // "",
  .model.display_name // .model.id // "",
  .model.effort // "",
  (.context_window.used_percentage | if . == null then "" else floor | tostring end),
  .workspace.git_worktree // "",
  (.terminal_width | if . != null and . > 0 then tostring else "" end)
] | join("\u001f")' 2>/dev/null)
cwd=${cwd:-$PWD}

reset=$'\e[0m'
bold=$'\e[1m'
text=$'\e[38;2;226;232;240m'
muted=$'\e[38;2;148;163;184m'
red=$'\e[38;2;248;113;113m'
yellow=$'\e[38;2;250;204;21m'
green=$'\e[38;2;74;222;128m'
violet=$'\e[38;2;167;139;250m'
amber=$'\e[38;2;251;191;36m'
blue=$'\e[38;2;96;165;250m'
emerald=$'\e[38;2;52;211;153m'
pink=$'\e[38;2;244;114;182m'

compact() {
  local slashes=${1//[^\/]/}
  if [ ${#slashes} -lt 3 ]; then printf '%s' "$1"; return; fi
  local rest=${1%/*}
  printf '…/%s/%s' "${rest##*/}" "${1##*/}"
}

host=${HOSTNAME%%.*}
host_color=$muted
[ "$host" = i9 ] && host_color=$red
user_color=$'\e[38;2;56;189;248m'
[ "$EUID" -eq 0 ] && user_color=$red
parts[HOST]="${user_color}${USER:-$(id -un)}${muted}@${bold}${host_color}${host}${reset}"

export GIT_OPTIONAL_LOCKS=0
if info=$(git -C "$cwd" rev-parse --path-format=absolute --show-prefix --git-dir --git-common-dir 2>/dev/null); then
  prefix=${info%%$'\n'*}
  rest=${info#*$'\n'}
  git_dir=${rest%%$'\n'*}
  common=${rest#*$'\n'}
  repo=${common%/.git}
  repo=${repo##*/}
  repo=${repo%.git}
  [ "$common" = "$HOME/.git" ] && repo="~"
  parts[PLACE]="${bold}${text}${repo}${reset}"
  [ -n "$prefix" ] && parts[PLACE]+="${muted}/$(compact "${prefix%/}")${reset}"

  if [ -z "$worktree" ] && [ "$git_dir" != "$common" ]; then
    case $cwd in
      */.claude/worktrees/*) worktree=${cwd#*/.claude/worktrees/}; worktree=${worktree%%/*} ;;
      *) worktree=${git_dir##*/} ;;
    esac
  fi
  branch=$(git -C "$cwd" symbolic-ref --short -q HEAD || git -C "$cwd" rev-parse --short -q HEAD)
  glyph=⎇
  if [ -n "$worktree" ]; then
    glyph=⧉
    [ "$branch" = "worktree-$worktree" ] && branch=$worktree
    server=$(systemctl --user show --property=ActiveState --property=Description "dev-server-$repo-$worktree" 2>/dev/null)
    case $server in
      *ActiveState=active*)
        url=${server#*Description=}
        parts[SERVER]="${violet}${url%%$'\n'*}${reset}"
        [ "$branch" = "$worktree" ] && branch=
        ;;
    esac
  fi
  [ ${#branch} -gt 28 ] && branch="${branch:0:27}…"
  [ -n "$branch" ] && parts[BRANCH]="${violet}${glyph} ${branch}${reset}"
else
  case $cwd in
    "$HOME" | "$HOME"/*) loc="~${cwd#"$HOME"}" ;;
    *) loc=$cwd ;;
  esac
  parts[PLACE]="${bold}${text}$(compact "$loc")${reset}"
fi

if [ -n "$model" ]; then
  base=${model%% \(*}
  if [ -z "$effort" ] && [ "$base" != "$model" ]; then
    paren=${model#*\(}
    paren=${paren%%\)*}
    effort=$paren
  fi
  case $base in
    Gemini\ *)
      rest=${base#Gemini }
      version=${rest%% *}
      family=${rest#* }
      tier=${family##* }
      short="${tier}${version}"
      case $tier in
        Carbon|Pro) model_color=$amber ;;
        Neon) model_color=$blue ;;
        Hydrogen|Flash|Lite) model_color=$emerald ;;
        Argon) model_color=$pink ;;
        *) model_color=$text ;;
      esac
      ;;
    Orchestrator)
      short=Orch
      model_color=$amber
      ;;
    *)
      name=${base#Claude }
      family=${name%% *}
      version=${name#* }
      short=$name
      [ "$family" != "$name" ] && short="${family:0:2}${version%% *}"
      case $family in
        Opus) model_color=$amber ;;
        Sonnet) model_color=$blue ;;
        Haiku) model_color=$emerald ;;
        Fable) model_color=$pink ;;
        *) model_color=$text ;;
      esac
      ;;
  esac
  parts[MODEL]="${model_color}${short}${reset}"
  case $effort in
    [Ll]ow) parts[MODEL]+="${muted}·L${reset}" ;;
    [Mm]edium) parts[MODEL]+="${muted}·M${reset}" ;;
    [Hh]igh) parts[MODEL]+="${muted}·H${reset}" ;;
    [Xx][Hh]igh) parts[MODEL]+="${muted}·XH${reset}" ;;
    [Mm]ax) parts[MODEL]+="${muted}·MAX${reset}" ;;
  esac
  case $model in *1M*) parts[MODEL]+="${muted}·1M${reset}" ;; esac
fi

if [ -n "$pct" ]; then
  level=$green
  [ "$pct" -ge 70 ] && level=$yellow
  [ "$pct" -ge 90 ] && level=$red
  parts[CONTEXT]="${level}${pct}%${reset}"
fi

cols=${width:-${COLUMNS:-}}
if [ -n "$cols" ] && [ "$cols" -gt 4 ]; then
  for dropped in BRANCH MODEL PLACE HOST CONTEXT; do
    line=${parts[*]}
    visible=${line//$'\e['*([0-9;])m/}
    [ ${#visible} -le $((cols - 4)) ] && break
    unset "parts[$dropped]"
  done
fi

printf '%s' "${parts[*]}"
