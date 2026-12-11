if [[ "$(ulimit -Sn)" != unlimited ]] && (( $(ulimit -Sn) < 8192 )); then
  ulimit -Sn 8192
fi

# zsh prompt: user@host:~$  (root → red user, i9 → red host)
setopt PROMPT_SUBST
PROMPT='%(!.%F{red}.%F{blue})%n%f@%F{${${${${HOST%%.*}:#i9}:+magenta}:-red}}%m%f:%F{green}%~%f$ '

# environment vars
export EDITOR=vim
export LS_COLORS="di=36:fi=0:ln=93:ex=32"
export PAGER="less"
export LESS="-FRX"
export LESSHISTFILE="$HOME/.cache/less-history"
export IPYTHONDIR="$HOME/.config/ipython"
export BAT_THEME="ansi"

# bun
export BUN_INSTALL="$HOME/.bun"
export PATH="$BUN_INSTALL/bin:$PATH"

# aliases (sourced last so PATH is fully set for echopath)
[ -f "$HOME/.zsh_aliases" ] && source "$HOME/.zsh_aliases"

# secrets (untracked)
[ -f "$HOME/.zsh_secrets" ] && source "$HOME/.zsh_secrets"

# completions (compinit must precede any completion source)
autoload -Uz compinit && compinit -C -d "$HOME/.cache/zcompdump"
[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"

# fzf
command -v fzf >/dev/null && source <(fzf --zsh)

# zoxide
command -v zoxide >/dev/null && eval "$(zoxide init zsh)"

_herdr_label_tabs() { (( ZSH_SUBSHELL )) || ~/.config/herdr/tab-cwd/label-tabs.sh }
[[ $HERDR_ENV == 1 ]] && autoload -Uz add-zsh-hook && add-zsh-hook chpwd _herdr_label_tabs


# Added by Antigravity CLI installer
export PATH="$HOME/.local/bin:$PATH"
export AGY_CLI_HIDE_LOGO=1
export AGY_CLI_HIDE_ACCOUNT_INFO=1
typeset -gA AGY_ANSI_PALETTE=(
  1  '#f87171'
  2  '#4ade80'
  3  '#facc15'
  4  '#a3b1c6'
  5  '#f472b6'
  6  '#fb923c'
  7  '#e2e8f0'
  8  '#64748b'
  9  '#fca5a5'
  10 '#34d399'
  11 '#fde047'
  12 '#f5b971'
  13 '#c084fc'
  14 '#38bdf8'
  15 '#f8fafc'
)
agy() {
  local k seq="" rst="" REPLY arg subcmd="" interactive=1 skip_next=0
  local -a run=(command agy)
  for arg in "$@"; do
    if (( skip_next )); then
      skip_next=0
      continue
    fi
    case $arg in
      --) break ;;
      -p|--print|--prompt|-p=*|--print=*|--prompt=*|-v|--version|-h|--help)
        interactive=0
        break
        ;;
      --add-dir|--agent|--conversation|-r|--resume|--effort|--input-format|--json-schema|--log-file|--mode|--model|--output-format|--print-timeout|--project|--prompt-interactive|-i|--settings)
        skip_next=1
        ;;
      -*) ;;
      *)
        subcmd=$arg
        break
        ;;
    esac
  done
  if (( interactive )) && [[ -t 0 && -t 1 && $subcmd != (models|usage|update|help|changelog|mcp|plugin|plugins|conversations|agent|agents|acp|login|logout|install|remote-control|mic-serve) ]]; then
    for k in ${(nk)AGY_ANSI_PALETTE}; do
      seq+=$'\e]4;'${k}';'${AGY_ANSI_PALETTE[$k]}$'\e\\'
      rst+=$'\e]104;'${k}$'\e\\'
    done
    local -a herdr_env=()
    [[ ${HERDR_ENV:-} == 1 && -z ${TMUX:-} && -z ${STY:-} ]] && herdr_env=(HERDR_AGENT=agy AGY_CLI_OSC94=on)
    run=(env "${herdr_env[@]}" AGY_OSC_SET=$seq AGY_OSC_RST=$rst python3 "$HOME/.gemini/antigravity-cli/pty-theme.py" "${commands[agy]}")
  fi
  local base_url
  if zmodload -F zsh/net/tcp b:ztcp 2>/dev/null && ztcp 127.0.0.1 47182 2>/dev/null; then
    ztcp -c $REPLY
    base_url=http://127.0.0.1:47182
  else
    base_url=${${TFY_BASE_URL:?set TFY_BASE_URL in ~/.zsh_secrets}%/}/gemini/gemini-primary/proxy
  fi
  GEMINI_API_KEY=${TFY_API_KEY:?} GOOGLE_GEMINI_BASE_URL=$base_url "${run[@]}" "$@"
}

# >>> grok installer >>>
if [ -d "$HOME/.grok" ]; then
  export PATH="$HOME/.grok/bin:$PATH"
  fpath=(~/.grok/completions/zsh $fpath)
  autoload -Uz compinit && compinit -C
fi
# <<< grok installer <<<
