if [ -d /opt/homebrew ]; then
  export HOMEBREW_PREFIX="/opt/homebrew"
  export HOMEBREW_CELLAR="/opt/homebrew/Cellar"
  export HOMEBREW_REPOSITORY="/opt/homebrew"
  fpath[1,0]="/opt/homebrew/share/zsh/site-functions"
  export PATH="/opt/homebrew/bin:/opt/homebrew/sbin${PATH+:$PATH}"
  [ -z "${MANPATH-}" ] || { export MANPATH="${MANPATH%"${MANPATH##*[!:]}"}"; export MANPATH=":${MANPATH#"${MANPATH%%[!:]*}"}"; }
  export INFOPATH="/opt/homebrew/share/info:${INFOPATH:-}"
fi

export PATH="$HOME/.elan/bin:$PATH"

export SHELL_SESSIONS_DISABLE=1

[[ $OSTYPE == darwin* ]] && ! ssh-add -T ~/.ssh/id_ed25519.pub 2>/dev/null && ssh-add --apple-load-keychain -q


# Added by Antigravity CLI installer
export PATH="$HOME/.local/bin:$PATH"

export PATH="$HOME/.local/share/mise/shims:$PATH"
