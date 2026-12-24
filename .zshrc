_nofile=$(ulimit -Sn)
[[ $_nofile != unlimited ]] && (( _nofile < 8192 )) && ulimit -Sn 8192
unset _nofile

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
[ -d "$HOME/.grok/completions/zsh" ] && fpath=("$HOME/.grok/completions/zsh" $fpath)
autoload -Uz compinit
_zc=($HOME/.cache/zcompdump(N.mh-24))
if (( $#_zc )); then
  compinit -C -d "$HOME/.cache/zcompdump"
else
  compinit -d "$HOME/.cache/zcompdump"
fi
unset _zc
[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"

# fzf
command -v fzf >/dev/null && source <(fzf --zsh)

# zoxide
command -v zoxide >/dev/null && eval "$(zoxide init zsh)"

_herdr_label_tabs() { (( ZSH_SUBSHELL )) || (~/.config/herdr/tab-cwd/label-tabs.sh </dev/null >/dev/null 2>&1 &) }
[[ $HERDR_ENV == 1 ]] && autoload -Uz add-zsh-hook && add-zsh-hook chpwd _herdr_label_tabs


# Added by Antigravity CLI installer
export PATH="$HOME/.local/bin:$PATH"
export AGY_CLI_HIDE_LOGO=1
export AGY_CLI_HIDE_ACCOUNT_INFO=1
agy() {
  local REPLY base_url
  if zmodload -F zsh/net/tcp b:ztcp 2>/dev/null && ztcp 127.0.0.1 47182 2>/dev/null; then
    ztcp -c $REPLY
    base_url=http://127.0.0.1:47182
  else
    base_url=${${TFY_BASE_URL:?set TFY_BASE_URL in ~/.zsh_secrets}%/}/gemini/gemini-primary/proxy
  fi
  if [[ -t 0 && -t 1 && ${HERDR_ENV:-} == 1 && -z ${TMUX:-} && -z ${STY:-} ]]; then
    AGY_CLI_OSC94=${AGY_CLI_OSC94:-on} GEMINI_API_KEY=${TFY_API_KEY:?} GOOGLE_GEMINI_BASE_URL=$base_url command agy "$@"
  else
    GEMINI_API_KEY=${TFY_API_KEY:?} GOOGLE_GEMINI_BASE_URL=$base_url command agy "$@"
  fi
}
