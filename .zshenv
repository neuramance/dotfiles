typeset -U path PATH fpath

skip_global_compinit=1

[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"

export PATH="$PATH:$HOME/.foundry/bin"
[ -d /usr/lib/postgresql/18/bin ] && export PATH="$PATH:/usr/lib/postgresql/18/bin"

[ -d /opt/homebrew/bin ] && export PATH="/opt/homebrew/bin:/opt/homebrew/sbin:$PATH"
[ -d "$HOME/.bun/bin" ] && export BUN_INSTALL="$HOME/.bun" PATH="$HOME/.bun/bin:$PATH"
[ -d "$HOME/.elan/bin" ] && export PATH="$HOME/.elan/bin:$PATH"
export PATH="$HOME/.local/share/mise/shims:$HOME/.local/bin:$PATH"

[[ ${HOST%%.*} == i9 && -z ${TURBO_HASH-} ]] && export TURBO_BINARY_PATH="$HOME/.local/bin/turbo-gate"
[[ ${HOST%%.*} == i9 ]] && export CARGO_BUILD_JOBS=12

export HOMEBREW_NO_ANALYTICS=1
export SUPABASE_ANALYTICS_ENABLED=false
export SUPABASE_TELEMETRY_DISABLED=1
