# dotfiles

Personal dotfiles for macOS and Debian/Ubuntu. The repository lives directly in the home directory and uses a deny-by-default `.gitignore`, so only explicitly managed files are public.

## Install

Back up any conflicting dotfiles first, then initialize the home directory as the worktree:

```sh
cd ~
git init
git remote add origin https://github.com/neuramance/dotfiles.git
git fetch origin
git checkout -B main origin/main
```

Bootstrap the platform-specific command-line dependencies:

On macOS:

```sh
bash ~/.config/scripts/mac-setup.sh
```

On Debian/Ubuntu:

```sh
bash ~/.config/scripts/apt-setup.sh
```

Open a new shell or run `source ~/.zshrc`. The equivalent aliases are `macsetup` and `aptsetup`.

The macOS script installs Homebrew when needed, then `jq`, Node.js, and the 1Password CLI from Homebrew, herdr, built from [its fork](#herdr-fork) by `herdr-fork-install` into `~/.local/bin`, as on i9, and the `fast-cli` npm package. Never install herdr with Homebrew: `~/.local/bin` comes before Homebrew on `PATH`, so a Homebrew copy never runs while `brew upgrade` keeps updating it. The apt script installs the shell, editor, terminal, mosh, PostgreSQL client, compiler, and download utilities used by these dotfiles, including `eza` and `gh` from their upstream apt repositories, and on amd64 Google Chrome for [agents](#headless-chrome-for-agents). These scripts install managed dependencies, not a complete workstation image.

The untracked files are not backed up in this repository: restore them on a new machine with `dr-vault restore <m4|i9>` (which pulls encrypted archives tagged `dr-backup` from your personal 1Password `Personal` vault; update them anytime with `dr-vault backup <m4|i9>` and audit with `dr-vault verify <m4|i9>`), or copy the ones listed under [Local-only state](#local-only-state) from the old machine. On macOS, once `~/.ssh/id_ed25519` is in place, run the command below, entering the key's passphrase once so the macOS keychain remembers it. From then on `.zprofile` loads the key into ssh-agent at login, so Git can sign commits after a restart.

On i9, link its mise config as described under [Local-only state](#local-only-state) and its herdr tab-name plugin as described under [herdr on i9](#herdr-on-i9).

```sh
ssh-add --apple-use-keychain ~/.ssh/id_ed25519
```

## Managed configuration

| Area | Files |
| --- | --- |
| Shell | `.zshrc`, `.zprofile`, `.zshenv`, `.zsh_aliases`, `.hushlogin` — prompt, environment, tool paths, login behavior, and common shell, Git, package-manager, development, and tmux shortcuts. |
| Terminal and editors | `.config/ghostty/config`, `.tmux.conf`, `.vimrc`, `.psqlrc`, `.config/rustfmt.toml` — Ghostty appearance and behavior (matched to iTerm2), tmux navigation and display, Vim defaults, PostgreSQL client behavior, and Rust formatting. |
| Toolchain | `.config/mise/config.<host>.toml` — each machine's global mise tools and settings: i9 pins Bun, Node, the Supabase CLI and pyright; m4 takes Node from Homebrew. |
| Git | `.gitconfig` — default branch, performance defaults (`untrackedCache`, `writeCommitGraph`), and SSH commit signing. Identity, credential helper, and signing key live in untracked `~/.gitconfig.local`, which the tracked file includes last so local values win. Required on any new machine, like `.zsh_secrets`. i9 signs with its own `~/.ssh/id_ed25519_signing`, which GitHub holds as a signing key only. |
| System display | `.config/fastfetch/`, `.config/herdr/config.toml`, `.config/herdr/tab-cwd/`, and `.local/bin/herdr-fork-install` — Fastfetch theme, host-specific logos, resource helpers, and Herdr theme, key bindings, sound setting, tab names, and the build of [its fork](#herdr-fork). |
| AI agents | `.codex/` and `.claude/` — global Codex and Claude Code instructions, settings, notifications, status line, plugin configuration, and reusable skills. |
| macOS | Moved to [macstate](https://github.com/neuramance/macstate) — declared system state with a read-only audit and an idempotent apply, no longer tracked in this repository. |
| Homebrew | `.Brewfile` — snapshot of top-level formulae, casks, taps, Mac App Store apps, and global npm, cargo, and uv tools. A record for deliberate review, not an automatic restore. Refresh with `brew bundle dump --file=~/.Brewfile --force --no-vscode`; verify with `brew bundle check --file=~/.Brewfile --no-upgrade`. Dropping `--no-upgrade` also reports available updates, so it fails whenever any package or App Store app has one pending. |
| Bootstrap | `.config/scripts/apt-setup.sh` and `.config/scripts/mac-setup.sh` — idempotent platform package setup; both run `.config/scripts/claude-browser-setup.sh`, which registers [headless Chrome for agents](#headless-chrome-for-agents). |
| Repository tooling | `repomix.config.json` and `.repomixignore` — bounded Repomix export configuration. |

## `wifi-speed`

`~/.local/bin/wifi-speed` measures a macOS Wi-Fi connection against Apple `networkquality`, Cloudflare, and Netflix Open Connect, then appends JSONL results to the untracked `~/.local/share/wifi-speed/log.jsonl`.

```sh
wifi-speed             # one run
wifi-speed -n 3        # median of three runs
wifi-speed --show      # last ten logged results
```

Run `wifi-speed --help` for all options.

## `open-remote`

`~/.local/bin/open-remote` makes Cmd-click work on server paths printed in an SSH session, such as files Claude Code writes on a remote host. It copies the file over SSH into `~/Library/Caches/open-remote/<host>/` and opens the copy with its default app. Each click copies the file again, and edits to the copy stay on the Mac.

Connect it in iTerm2 under Settings → Profiles → Advanced → Smart Selection → Edit. Add a rule with precision **Very High** and this regular expression:

```text
(?<![A-Za-z0-9._~+@%/-])/(?:root|home|srv)/[A-Za-z0-9._~+@%,=/-]*[A-Za-z0-9_~+@%=/-](?::[0-9]+){0,2}
```

Under Edit Actions, add **Run Command…** with this parameter, replacing `w@i9` with the server:

```sh
"$HOME/.local/bin/open-remote" w@i9 '\0'
```

The rule matches only `/root`, `/home`, and `/srv` paths, which macOS does not use, so Cmd-click on local paths keeps its normal behavior. The server must accept your SSH key without a prompt, and the user must be your login user: i9's sshd refuses `root`, which shows as `scp: Connection closed`. Failures appear as a macOS notification and in iTerm2's Script Console (Scripts → Manage → Console).

## `i9-tunnel`

`~/Library/LaunchAgents/io.github.neuramance.i9-tunnel.plist` keeps one SSH tunnel to `i9` open, so a dev server on i9 opens in the Mac's browser at the same `http://localhost:<port>`, hot reload included. It forwards ports 3000–3099 and the local Supabase dev-stack ports (54321–54324 and 54331–54371) that browser apps call. While the direct Ethernet cable is in, it connects to i9's OpenSSH over the cable; otherwise it connects through the `Host i9` entry over Tailscale, and moves to the cable within 10 seconds of i9 answering there. Tailscale cannot carry it over the cable: its macOS network extension binds its sockets to the default-route interface, here Wi-Fi, so it never answers i9's probes on the cable and relays through DERP instead ([tailscale#21198](https://github.com/tailscale/tailscale/issues/21198)). It uses `~/.ssh/known_hosts`, and writes its latest attempt to `~/Library/Logs/i9-tunnel.log`. macOS loads it at login and restarts it within 10 seconds whenever it exits, as when the cable is pulled and the connection stops answering for 45 seconds. A port another Mac process already holds is skipped, so stop the tunnel with `launchctl bootout gui/$(id -u)/io.github.neuramance.i9-tunnel` before running a local Supabase on the same ports.

Away from the cable it needs Tailscale on both machines and logs in to i9's OpenSSH on port 2222 as `i9-tunnel` with the key `~/.ssh/i9-tunnel`, as [`agent-sounds`](#agent-sounds) also does. `i9-tunnel` is a system account with no shell or home, named in `AllowUsers` in `/etc/ssh/sshd_config.d/90-access.conf`. `/etc/ssh/sshd_config.d/99-i9-tunnel.conf` lets it forward only to the ports above and listen only on `127.0.0.1:47123`, refuses its commands and Unix-socket forwards, and drops an unresponsive connection within about a minute, which frees the agent-sounds port. Its public key is in the root-owned `/etc/ssh/i9-tunnel.authorized_keys`, after `restrict,port-forwarding` and a `from=` option naming m4's tailnet addresses and its cable address, `10.42.0.1`. To recreate them on i9:

```sh
sudo useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin --comment 'm4 SSH tunnels' i9-tunnel
printf 'restrict,port-forwarding,from="%s,%s,10.42.0.1" %s\n' "$(tailscale ip -4 m4)" "$(tailscale ip -6 m4)" "$(ssh m4 cat .ssh/i9-tunnel.pub)" | sudo tee /etc/ssh/i9-tunnel.authorized_keys >/dev/null
{ printf 'Match User i9-tunnel\n\tAuthorizedKeysFile /etc/ssh/i9-tunnel.authorized_keys\n\tForceCommand /usr/sbin/nologin\n\tAllowStreamLocalForwarding no\n\tPermitOpen'; printf ' 127.0.0.1:%s' $(seq 3000 3099) $(seq 54321 54324) 54331 54341 54351 54361 54371; printf '\n\tPermitListen 127.0.0.1:47123\n\tClientAliveInterval 15\n'; } | sudo tee /etc/ssh/sshd_config.d/99-i9-tunnel.conf >/dev/null
sudo sed -i 's/^AllowUsers .*/& i9-tunnel/' /etc/ssh/sshd_config.d/90-access.conf
sudo sshd -t && sudo systemctl reload ssh
```

The tunnels check i9's host key against its `i9` entry in `known_hosts` (`HostKeyAlias=i9`), because the cable address and port 2222 reach the same sshd as `ssh i9`. On a new Mac, create the key with `ssh-keygen -t ed25519 -N '' -C i9-tunnel@m4 -f ~/.ssh/i9-tunnel` and rerun the `printf … authorized_keys` line on i9. After replacing i9, run `ssh-keygen -R i9` and `ssh i9` once on the Mac to trust its new host key; the tunnels reconnect on their own.

## `i9-netconsole`

`~/Library/LaunchAgents/io.github.neuramance.i9-netconsole.plist` listens on the cable address, UDP `10.42.0.1:6666`, and appends each kernel message i9 sends, stamped with the Mac's time, to `~/Library/Logs/i9-netconsole.log`. i9's kernel sends warnings and worse there (everything once it panics) straight from the network driver, so the cause of a hang reaches the Mac even when i9's disk or userspace has stopped. A line reads `<time> <level>,<sequence>,<microseconds since boot>,-;<message>`. Messages sent while the cable is out or the Mac is asleep are lost; macOS restarts the listener every 10 seconds until the cable address exists.

On i9, three pieces turn a hang into a record and a reboot. `netconsole.service` loads the sender, addressed to the Mac adapter's MAC, because the Mac drops a unicast datagram sent to the broadcast MAC. `kernel.hung_task_panic` panics when a task has been blocked for 240 seconds, which kdump saves to `/var/crash` before rebooting. systemd arms the Intel TCO watchdog, which resets the machine when PID 1 has not run for 10 minutes; that is long enough for the hung-task panic and its dump to finish first. To recreate them on i9, with `en7`'s address from `networksetup -listallhardwareports` on the Mac in place of `<en7 MAC address>`:

```sh
printf '[Unit]\nDescription=Load the Intel TCO watchdog driver, which Ubuntu deny-lists for automatic loading\nDefaultDependencies=no\nBefore=sysinit.target\n\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/usr/sbin/modprobe iTCO_wdt\n\n[Install]\nWantedBy=sysinit.target\n' | sudo tee /etc/systemd/system/iTCO_wdt.service >/dev/null
printf '[Unit]\nDescription=Send kernel messages to m4 over the direct Ethernet link\nBindsTo=sys-subsystem-net-devices-enp3s0.device\nAfter=sys-subsystem-net-devices-enp3s0.device\n\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/usr/sbin/modprobe netconsole netconsole=+6665@10.42.0.2/enp3s0,6666@10.42.0.1/%s\nExecStop=/usr/sbin/modprobe -r netconsole\n\n[Install]\nWantedBy=multi-user.target\n' '<en7 MAC address>' | sudo tee /etc/systemd/system/netconsole.service >/dev/null
sudo mkdir -p /etc/systemd/system.conf.d
printf '[Manager]\nRuntimeWatchdogSec=10min\n' | sudo tee /etc/systemd/system.conf.d/watchdog.conf >/dev/null
printf 'kernel.hung_task_panic = 1\nkernel.hung_task_timeout_secs = 240\nkernel.hung_task_check_interval_secs = 30\nkernel.printk = 5 4 1 7\n' | sudo tee /etc/sysctl.d/90-hang-capture.conf >/dev/null
sudo systemctl daemon-reload && sudo systemctl enable --now iTCO_wdt netconsole && sudo systemctl restart systemd-sysctl && sudo systemctl daemon-reexec
```

## `chrome-bridge`

`.config/chrome-bridge/chrome-bridge.swift` and `.config/chrome-bridge/Info.plist` build `~/Applications/chrome-bridge.app` (`io.github.neuramance.chrome-bridge`), a native arm64 helper loaded by the untracked `~/Library/LaunchAgents/com.w.chrome-bridge-i9.plist`. It watches Chrome's `DevToolsActivePort`, serves status on `127.0.0.1:47129`, and reverse-forwards Chrome remote debugging (`127.0.0.1:9222`) to `i9` (`~/.local/bin/chrome-bridge-receive`) with `-o ControlMaster=no` so it stays isolated from interactive SSH multiplexing. On i9, `/etc/ssh/sshd_config.d/99-z-keepalive.conf` (`Match all`, `ClientAliveInterval 30`, `ClientAliveCountMax 3`, lexically after `99-i9-tunnel.conf` so `i9-tunnel` keeps 15 seconds) reaps orphaned `9222` sockets within 90 seconds after the Mac sleeps or drops Wi-Fi. Running as a dedicated signed bundle lets macOS 27 App Data Protection / Full Disk Access be granted only to `chrome-bridge.app` rather than `/opt/homebrew/bin/python3`. Build or rebuild with:

```sh
app=~/Applications/chrome-bridge.app
mkdir -p "$app/Contents/MacOS"
cp ~/.config/chrome-bridge/Info.plist "$app/Contents/"
swiftc -O ~/.config/chrome-bridge/chrome-bridge.swift -o "$app/Contents/MacOS/chrome-bridge"
codesign --force --sign - "$app"
```

## Remote Login on m4 (`i9 → m4`)

Remote Login (`com.openssh.sshd`) on m4 lets AI agents on i9 run non-interactive commands on the Mac via `ssh -o BatchMode=yes m4 '<cmd>'` (Tailscale) or `m4eth` (direct Ethernet cable). Auth and source restrictions are layered across three files:

- `/etc/ssh/sshd_config.d/90-keys-only.conf` (managed by [macstate](https://github.com/neuramance/macstate)): `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PermitRootLogin no`.
- `/etc/ssh/sshd_config.d/95-allow-i9.conf` (host-local, never overwritten by `macstate`): `AllowUsers` restricted to `w` from i9's tailnet IPv4/IPv6 and cable addresses, plus `DisableForwarding yes`, `AuthenticationMethods publickey`, `MaxAuthTries 3`, `LoginGraceTime 30`, `ClientAliveInterval 60`, `ClientAliveCountMax 3`.
- `~/.ssh/authorized_keys` (`0600`): holds only i9's dedicated `~/.ssh/id_ed25519.pub` prefixed with `from="<i9-ts4>,<i9-ts6>,<i9-cable>",no-port-forwarding,no-agent-forwarding,no-X11-forwarding`.

On i9, untracked `~/.ssh/config` defines `Host m4` and `Host m4eth` (`HostKeyAlias m4`) with `IdentitiesOnly yes`, `ForwardAgent no`, `ControlMaster auto`, `ControlPersist 600`, `ConnectTimeout 10` (`5` on cable), `ServerAliveInterval 15`, and `ServerAliveCountMax 3` so sessions fail cleanly when m4 sleeps or switches networks. `.zshenv` prepends `/opt/homebrew/bin`, `~/.bun/bin`, and `~/.elan/bin` so non-interactive `ssh m4` commands see Homebrew, Bun, and Elan tools. Remote commands run in `sshd-session`'s TCC context (Full Disk Access for remote users stays off), `w` has no passwordless `sudo`, and m4 sleeps on battery (`womp=0`). To recreate the root drop-ins on m4 (substituting i9's tailnet and cable addresses):

```sh
printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin no\n' | sudo tee /etc/ssh/sshd_config.d/90-keys-only.conf >/dev/null
printf 'AllowUsers w@<i9-ts4> w@<i9-ts6> w@<i9-cable>\nDisableForwarding yes\nAuthenticationMethods publickey\nMaxAuthTries 3\nLoginGraceTime 30\nClientAliveInterval 60\nClientAliveCountMax 3\n' | sudo tee /etc/ssh/sshd_config.d/95-allow-i9.conf >/dev/null
sudo chmod 644 /etc/ssh/sshd_config.d/90-keys-only.conf /etc/ssh/sshd_config.d/95-allow-i9.conf
sudo /usr/sbin/sshd -t && sudo launchctl kickstart -k system/com.openssh.sshd
```

## `pdash`

[pdash](https://github.com/neuramance/pdash) is a dashboard that Claude Code edits on i9 and Next hot-reloads. On i9, `~/.config/systemd/user/pdash.service` runs its `pnpm dev` in `~/code/pdash`, which binds `next dev` to `127.0.0.1:3030`. Lingering starts it at boot, and it restarts 5 seconds after any exit, a clean one or a SIGTERM included, so only `systemctl --user stop pdash` keeps it down. After cloning the repository there and running `pnpm install` in it, start it with `systemctl --user enable --now pdash`.

On the Mac, `~/Applications/pdash.app` shows `http://localhost:3030`, which [`i9-tunnel`](#i9-tunnel) forwards, in a window with no browser interface. Its source, `.config/pdash-window/pdash.swift`, puts a WKWebView in a window whose transparent title bar lets the page fill it: the window buttons sit over the page's margin, and a strip as tall as the title bar drags the window once a press moves more than 3 points, while a press released in place reaches the page as a click, as scrolling and right-clicks do, so the page's controls work up to the window's top edge. A link to anywhere but the board, such as a dev server on the board's i9 tab, opens in the default browser instead of replacing the board. Chrome's installed-app window keeps a title bar, hiding it with Window Controls Overlay needs CSS that pdash's style linter refuses, and Electron would ship a second Chromium for one page. When a load fails, as when Next reloads the page while the tunnel is still down after the Mac wakes, the app loads it again every 2 seconds until it answers, where Chrome leaves an error page; it also reloads when WebKit's content process dies. Open it manually with `open -a ~/Applications/pdash.app` (no login LaunchAgent). Its icon, `.config/pdash-window/icon.svg`, is the board's own look: three square bars on black, the tallest in the board's magenta, inside the 824-pixel rounded square of Apple's 1024-pixel icon grid, which macOS 26 shows as drawn rather than shrinking it onto a grey tile. Icon Composer's layered format would need Xcode's `actool`, which the Command Line Tools lack, so the build turns the SVG into `AppIcon.icns` with `sips` and `iconutil`. Build it, or rebuild it after quitting it and changing the source, with:

```sh
app=~/Applications/pdash.app
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp ~/.config/pdash-window/Info.plist "$app/Contents/"
swiftc -O -parse-as-library ~/.config/pdash-window/pdash.swift -o "$app/Contents/MacOS/pdash"
iconset=$(mktemp -d)/AppIcon.iconset
mkdir "$iconset"
for size in 16 32 128 256 512; do
  sips -s format png -z $size $size ~/.config/pdash-window/icon.svg --out "$iconset/icon_${size}x${size}.png"
  sips -s format png -z $((size * 2)) $((size * 2)) ~/.config/pdash-window/icon.svg --out "$iconset/icon_${size}x${size}@2x.png"
done
iconutil -c icns "$iconset" -o "$app/Contents/Resources/AppIcon.icns"
codesign --force --sign - "$app"
open -a "$app"
```

## nerdr on i9

Agents run in i9's nerdr session (custom fork of herdr; internal sockets, `HERDR_*` env vars, and `~/.config/herdr/` stay unchanged for clean upstream merges). Attach to it from the Mac with `nerdr --remote i9 --remote-keybindings server`, aliased to `nri9` in `.zsh_aliases`, rather than running `nerdr` inside `ssh i9`: the panes and their processes stay on i9, the Mac draws the interface, and Ctrl+V sends the Mac's clipboard image, such as a screenshot taken with Cmd-Ctrl-Shift-4, to a temporary file on i9 and pastes its path, which Claude Code attaches as an image. Inside `ssh i9`, nerdr runs entirely on i9 and a dropped screenshot arrives as a Mac path that i9 cannot open. `nri9eth` attaches to the same session through `i9eth`, an `~/.ssh/config` host for i9's OpenSSH on the direct Ethernet link, skipping Wi-Fi and Tailscale while the cable is in. `--remote-keybindings server` takes key bindings from i9's nerdr server instead of the Mac's, because a remote attach with the Mac's bindings drops custom commands, and `prefix+x` and `prefix+shift+x` are custom commands that ask before closing a pane or tab. nerdr's own sounds are off in `.config/herdr/config.toml`, because [`agent-sounds`](#agent-sounds) plays them for every pane.

Each tab is named by the working directory of its focused pane, as tmux names windows with `#{b:pane_current_path}` in `.tmux.conf`: a tab in `~/code/project-a` is named `project-a`, a tab in the home directory `w`, and a tab in `/` `/`. `~/.config/herdr/tab-cwd/label-tabs.sh` reads the session with `$HERDR_BIN_PATH api snapshot` and renames each tab whose label differs from the last component of that directory, as nerdr reports it, with symlinks resolved; it stops each call after 2 seconds, and holds a lock on its own file from the read to the last rename, so a run with an older snapshot never overwrites a newer label. The 1-based slot number that `prefix+1..9` switches to is drawn by the client tab bar itself (`show_tab_numbers_on_tabs = true`, and automatically across all endpoints when the sidebar `[all tabs]` toggle is active), so local and remote tabs never show duplicate numbers. zsh runs `label-tabs.sh` from a `chpwd` hook in `.zshrc` whenever a shell in a nerdr pane changes directory, and nerdr runs it from the plugin in the same directory whenever a pane is created, focused, moved, closed, or exits, or a tab is moved or closed. Link the plugin on each machine whose nerdr server runs the panes, i9 here, with `nerdr plugin link ~/.config/herdr/tab-cwd`, and again whenever the events in `herdr-plugin.toml` change: nerdr copies them into the untracked `~/.config/herdr/plugins.json`. A tab renamed by hand keeps its name only until the next directory or focus change, so `.config/herdr/config.toml` turns off nerdr's name prompt for new tabs.

nerdr draws each tab's agent status and a space before that name, so the tab row is also the agent list: a tab named `1 project-a` whose agent is working shows as `◐ 1 project-a`. Seven `[ui]` settings in `.config/herdr/config.toml` shape the tab row. `show_agent_status_on_tabs`, from [nerdr](#nerdr), draws the status of the tab's agent that most needs attention. `status_indicators = "symbols"` gives each status its own glyph, in the sidebar too: `×` blocked, `◐` working, `✓` done, `○` idle, and `·` no agent. `blocked_status_icon = "?"`, from the fork, draws `?` in place of that `×`, because a blocked agent is waiting for an answer and `×` reads as a failure. `✓` marks an agent that finished in a tab not looked at since. An unfocused tab draws its glyph in the sidebar's status color: red blocked, yellow working, teal done, and green idle. The focused tab draws it in its text color, because the status colors are unreadable on the accent fill, which is why the glyphs must differ in shape. `tab_padding = 0`, from the fork too, removes the 2 blank columns upstream puts on each side of a name, so a tab's status glyph is its first column and its name and title are left-aligned after it; a tab still stays at least 8 columns wide, as in upstream herdr. `show_terminal_title_on_tabs`, also from the fork, makes the tab row two rows high and draws under each name, dimmed, the terminal title of the same agent, which for Claude Code is its name for the session's task: `Header tabs icon spacing` under `◐ 4 w`. The name says where a tab works and the title says on what, which tells apart tabs in one directory. A tab widens to fit its title as far as the row allows: every title gets the same largest width that keeps all tabs on screen, a longer one ends in `…`, the columns left over go one each to the first tabs with a cut title so the row is filled, and a tab is never narrower than its name or 8 columns. When even the names do not fit, the row scrolls between `<` and `>`, a `…` in a column of its own marks the side with tabs out of view, and every tab is as wide as its name, at least 8 columns, so a tab never widens for its title while the row scrolls. A tab without an agent has no title. `new_tab_button = false`, from the fork as well, removes the `+` at the end of the tab row and gives its 3 columns to the tabs; `prefix+c` still opens a tab. The Mac's nerdr draws the tab row, so these settings act through the Mac's copy of the file. Because the tab row carries what the sidebar's agent list shows, `sidebar_collapsed_mode = "hidden"` there makes `prefix+b` remove the sidebar instead of leaving a 4-column rail.

## nerdr

nerdr on both machines is built from [neuramance/nerdr](https://github.com/neuramance/nerdr), a custom fork of [herdrdev/herdr](https://github.com/herdrdev/herdr) whose `master`/`tabs` branches track the latest stable herdr release plus the fork's commits. They add the `[ui]` settings `show_agent_status_on_tabs`, `blocked_status_icon`, `tab_padding`, `show_terminal_title_on_tabs`, `show_endpoint_indicator_on_tabs` (palette-native active/inactive tab surfaces, `text` for local tab headings and `yellow` for remote tab headings, and `overlay1`/`overlay0` subtitles), `show_tab_numbers_on_tabs` (1-based tab bar slot numbers matching `prefix+1..9`), and `new_tab_button`, plus sidebar `[connect]` / `[disconnect] ●` and `[all tabs]` toggles (with unique cross-machine slot numbering and `prefix+1..9` navigation across all visible tabs), 1-click `[copy]` code-block pills, and hardened `agy`/Claude detection; all seven settings leave herdr as upstream draws it unless set, except that a tab's label starts right after its padding instead of being centred. Upstream has open requests for both, [#1429](https://github.com/herdrdev/herdr/discussions/1429) and [#3299](https://github.com/herdrdev/herdr/discussions/3299), and closes pull requests from outside contributors, so the fork lasts until upstream ships its own.

`nerdr-install` builds `master`, replaces `~/.local/bin/nerdr`, and hands off a running local server in-place via `nerdr server live-handoff` without ending panes, in about 2 minutes. It needs `cargo` from rustup, which installs the Rust version nerdr pins. It downloads Zig 0.16.0, which nerdr's vendored terminal library requires, checks its SHA-256, and keeps it, the source and the build in `~/.cache/nerdr`. A running client keeps the binary it started with, so detach and attach again for a new client.

Never run `nerdr update`: it pulls upstream herdr releases, which report the fork's settings as unknown keys and draw tabs without status. When upstream herdr announces a new version, move the commits onto the new release tag in `~/code/nerdr` on i9, whose `upstream` remote is herdrdev/herdr, then run `nerdr-install` on each machine:

```bash
cd ~/code/nerdr
git fetch upstream --tags
git rebase --onto v0.9.6 v0.9.5 tabs
git branch -f master tabs
git push --force-with-lease origin tabs master
```

`git describe --tags --abbrev=0 tabs` names the release the branch is on. To return to the official upstream build, remove the fork settings and run `curl -fsSL --max-time 60 https://herdr.dev/install.sh | sh`.

## `agent-sounds`

Claude Code and Codex run `~/.claude/play-notification.sh` when a turn ends (Purr) and when they need input (Funk). On the Mac it plays the sound with `afplay`. On i9 it sends the sound's name to `127.0.0.1:47123`, which a reverse SSH tunnel carries to the Mac, and the Mac plays it; when the Mac does not answer `ok` within a second, it rings the terminal bell instead, which iTerm2 plays.

`~/Library/LaunchAgents/io.github.neuramance.agent-sounds.plist` listens on the Mac's `127.0.0.1:47123`, plays `Purr` or `Funk` from `/System/Library/Sounds` and ignores anything else; launchd starts it only when a sound arrives. `~/Library/LaunchAgents/io.github.neuramance.agent-sounds-tunnel.plist` keeps the reverse tunnel from i9's `127.0.0.1:47123` to it open through the same `Host i9` entry and `i9-tunnel` login as [`i9-tunnel`](#i9-tunnel), and writes its latest attempt to `~/Library/Logs/agent-sounds-tunnel.log`. It runs apart from `i9-tunnel` because it exits whenever i9 still holds the port for a dropped connection, and retries every 10 seconds until it gets it. macOS loads both at login; to load them now, run `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/<label>.plist` for each, and `launchctl bootout gui/$(id -u)/io.github.neuramance.agent-sounds-tunnel` stops the tunnel.

On the Mac, `printf 'Purr\n' | nc -w 1 127.0.0.1 47123` plays Purr and prints `ok`; on i9, `echo '{"hook_event_name":"Stop"}' | ~/.claude/play-notification.sh` plays it through the tunnel. A new sound must be named in both `play-notification.sh` and the listener's `case`.

## `nessie-daemon` on i9

Claude Code on i9 writes its sessions to i9's `~/.claude/projects`, which the Mac app never reads: its Claude Code integration is local to the Mac, and its SSH import handles only OpenClaw. So i9 runs Nessie's headless daemon, `@nessielabs/daemon` pinned to 0.5.360 in `~/.local/share/nessie-daemon` (`npm install --save-exact`), which uploads new sessions to Nessie Cloud; the Mac app pulls them through Cloud Sync as the source "Claude Code on i9". `~/.config/systemd/user/nessie-daemon.service` starts it at boot, since lingering is on, and restarts it if it fails; its `daemon start` also turns on the ingestion and cloud-sync timers. The sign-in lives in `~/.local/share/nessie/credentials.json` (mode 600), because i9 has no keyring, and the daemon logs to `~/.local/state/nessie-daemon/nera.log`. To set it up again, run `~/.local/share/nessie-daemon/node_modules/.bin/nessie-daemon login --no-open --sources claude_code --no-background`; before opening the link it prints, forward its callback port to the Mac with `ssh -N -L 127.0.0.1:<port>:127.0.0.1:<port> i9`, then run `systemctl --user enable --now nessie-daemon`. Never pass `--api-key`: command-line arguments are visible in `/proc`. On i9, `~/.local/bin/nessie` links to the daemon's embedded CLI, so agents in herdr can read and search the Nessie library there, and the untracked `~/.claude/skills/nessie/SKILL.md` and `~/.codex/skills/nessie/SKILL.md` describe its commands, which differ from the Mac app's CLI: it has `grep` but no `search`, `find`, `context`, `transcript`, `check-in`, or `skill`. After an upgrade, update `NERA_HOST_APP_VERSION` in the unit and check that skill against `nessie --help`. `nessie-daemon status` on i9 shows when ingestion and cloud sync last succeeded. As of 2026-10-13 every i9 session reaches Nessie Cloud, but the Mac app's Cloud Sync pulls none of them, so they do not appear as "Claude Code on i9" on the Mac; that is open with Nessie.

## Moshi on i9

The Moshi iOS app logs in to i9's OpenSSH on port 2222 with a key it creates on the phone, then switches to mosh. sshd answers ports 22 and 2222 alike, and the firewall opens only 2222 to the phone. Root-owned files, none tracked here, make this work. `/etc/systemd/system/ssh.socket.d/60-extra-port.conf` adds IPv4 and IPv6 `ListenStream` lines for port 2222 to `ssh.socket`; apply it with `sudo systemctl daemon-reload && sudo systemctl restart ssh.socket`. `/etc/nftables.d/ingress-guard.nft`, loaded by `ingress-guard.service`, restricts tailnet access by device, allowing TCP 2222 and, for mosh, `udp dport 60000-61000` for paired mobile devices; apply it with `sudo systemctl reload ingress-guard`. Without the UDP rule the app logs in but mosh fails with `Time out waiting for server`, which the app's Auto transport hides by falling back to SSH. `AllowUsers` in `/etc/ssh/sshd_config.d/90-access.conf` must name every account that logs in.

To pair an account, install mosh, which `apt-setup.sh` does, and moshi-hook as that user: `curl -fsSL https://getmoshi.app/install.sh | sh` puts it in `~/.local/bin` and starts its daemon as a systemd user service. Then run `moshi-hook host setup --port 2222` as that user and scan the QR code with Moshi before it expires; whoever scans it gets SSH access as that user. Setup adds the phone's public key to that user's `~/.ssh/authorized_keys`. `moshi-hook host list` shows the pairings, `moshi-hook host revoke` removes one, and `moshi-hook doctor` checks which app features work.

## `turbo-gate` on i9

On i9, `.zshenv` sets `TURBO_BINARY_PATH` to `~/.local/bin/turbo-gate`, so turbo's launcher in every checkout (`node_modules/.bin/turbo`, which `pnpm check`, `pnpm test`, `pnpm build` and `pnpm exec turbo run …` all start) runs the gate in place of its binary. The gate takes one of two lanes, the locks `~/.cache/turbo-gate.1.lock` and `turbo-gate.2.lock`, then becomes the checkout's own turbo with the variable unset, so signals and the exit status are turbo's own. Nothing a run starts is gated again: `.zshenv` leaves the variable unset inside a turbo task, where turbo sets `TURBO_HASH`. The first lane is always open; the second only while 47 GiB of memory is available, twice the 19 GiB a from-scratch `pnpm check` in a large monorepo peaks at plus a tenth of i9's 92. With memory to spare, two turbo runs across all of `w`'s sessions overlap, a short one beside a long one; with memory tight they go one at a time; a third always waits. Three such checks started together peak at 37 GiB through the gate, as much as two ungated; three at once ungated fits the stall of 2026-11-20.

A run that has to wait says so on stderr, looks again five times a second, and gives up with exit status 75 after 15 minutes. A `tail --pid` the gate leaves behind keeps the lane's lock open until turbo's launcher exits, within a tenth of a second; turbo and everything it starts have the descriptor closed, so no server a task leaves running keeps a lane. `lslocks` names the holders. A turbo run meant to last, such as `pnpm fuzz`, holds a lane, and with memory tight every other run: start it ungated with `TURBO_BINARY_PATH= pnpm fuzz`.

## `i9` build and storage guardrails

Five host guardrails protect i9's DRAM-less NVMe and 92 GiB RAM under concurrent multi-agent Rust/Go workloads:

- `~/.local/bin/cache-prune` and `~/.config/systemd/user/cache-prune.{service,timer}` run every 2 hours (`Nice=15`, best-effort priority 7) and prune only verified-inactive (`0` `/proc` references) build cache directories (`target*`, `*-target`, `go-cache*`, `gocache`, `gotmp`, `gomodcache`, `gradle-home`, `warm-foundry-cache`) under `~/.cache/money-sprint` and orphaned `~/.cache/go-*` older than 24 hours normally or 2 hours once `/` reaches 70% (plus `docker builder prune -af --filter until=12h` at 75%). Enable with `systemctl --user enable --now cache-prune.timer`.
- `.zshenv` exports `CARGO_BUILD_JOBS=12` on i9; host-local `~/.cargo/config.toml` (`[build]` / `jobs = 12`) enforces the same cap for non-zsh shells (`bash -c`, systemd).
- `/etc/sysctl.d/90-dirty-writeback.conf` caps dirty page cache at `256 MiB` background / `1 GiB` hard (`vm.dirty_background_bytes = 268435456`, `vm.dirty_bytes = 1073741824`) instead of Linux's 10%/20% (`9.2`/`18.4 GiB`) defaults and sets `vm.page-cluster = 0` (single-page 4 KiB swap-in), preventing multi-minute writeback stalls and swap readahead amplification on consumer NVMe.
- `/etc/tmpfiles.d/zswap.conf` enables in-kernel `zswap` with `zstd` compression and a `15%` RAM pool cap (`~13.8 GiB` compressed, absorbing `~45–55 GiB` of swapped pages in RAM with built-in LRU shrinker eviction to `/swap.img`, zero extra packages or daemons, and zero disk writes until the pool fills).
- `/etc/systemd/system/fstrim.service.d/10-nvme-minimum.conf` adds `--minimum 16M` to weekly `fstrim.service` so small fragmented extents do not stall the SSD controller.

To recreate the root-owned drop-ins on i9:

```sh
printf 'Match all\n\tClientAliveInterval 30\n\tClientAliveCountMax 3\n' | sudo tee /etc/ssh/sshd_config.d/99-z-keepalive.conf >/dev/null
printf 'vm.dirty_background_bytes = 268435456\nvm.dirty_bytes = 1073741824\nvm.page-cluster = 0\n' | sudo tee /etc/sysctl.d/90-dirty-writeback.conf >/dev/null
printf 'w /sys/module/zswap/parameters/compressor - - - - zstd\nw /sys/module/zswap/parameters/max_pool_percent - - - - 15\nw /sys/module/zswap/parameters/enabled - - - - Y\n' | sudo tee /etc/tmpfiles.d/zswap.conf >/dev/null
sudo mkdir -p /etc/systemd/system/fstrim.service.d
printf '[Service]\nExecStart=\nExecStart=/sbin/fstrim --listed-in /etc/fstab:/proc/self/mountinfo --minimum 16M --verbose --quiet-unsupported\n' | sudo tee /etc/systemd/system/fstrim.service.d/10-nvme-minimum.conf >/dev/null
sudo chmod 0644 /etc/ssh/sshd_config.d/99-z-keepalive.conf /etc/sysctl.d/90-dirty-writeback.conf /etc/tmpfiles.d/zswap.conf /etc/systemd/system/fstrim.service.d/10-nvme-minimum.conf
sudo sshd -t && sudo systemctl reload ssh && sudo sysctl --system && sudo systemd-tmpfiles --create /etc/tmpfiles.d/zswap.conf && sudo systemctl daemon-reload
```

## Headless Chrome for agents

Claude Code looks at and tests pages in the machine's own Google Chrome, headless, through the `chrome-devtools` MCP server ([chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp), from the Chrome DevTools team), as the Browsers section of `.claude/CLAUDE.md` tells it. `.config/scripts/claude-browser-setup.sh` holds the server's definition, pinned version included, and registers it at user scope in the untracked `~/.claude.json`, replacing any earlier registration; `apt-setup.sh` and `mac-setup.sh` run it, and it only says so when `claude` is not installed yet, so run it again after installing Claude Code and Node. Sessions started before a change keep the old server until they restart. `claude mcp get chrome-devtools` shows whether it connects.

The server starts Chrome on a new temporary profile (`--isolated`), so sessions share no cookies and each signs in to an app under test with that project's test account, and it redacts sensitive network headers (`--redact-network-headers`) so cookies and tokens stay out of session transcripts. On i9 against a local dev server it ran a sign-in flow about 15 times as fast per action as the Claude extension in the Mac's Chrome did through the tunnel (2026-11-24), so `ccd` and `cdw` no longer pass `--chrome`; `ccd --chrome` still starts a session with the extension's tools, and `ccd --resume --chrome` reopens an existing conversation with them, for work that needs the Mac browser's own logins or that the user wants to watch.

On Debian and Ubuntu, `apt-setup.sh` installs `google-chrome-stable` from Google's download, and the package adds Google's apt repository as `/etc/apt/sources.list.d/google-chrome.sources`, so `apt` updates it; on macOS the server uses the installed Google Chrome app. Chrome runs with its sandbox, which needs unprivileged user namespaces: Ubuntu's AppArmor profile `/etc/apparmor.d/chrome` allows them for `/opt/google/chrome/chrome`, so a browser at a path no profile names, such as Playwright's, aborts with `No usable sandbox!` unless its launcher turns the sandbox off.

unattended-upgrades installs Chrome's updates only when the root-owned `/etc/apt/apt.conf.d/52unattended-thirdparty`, not tracked here, holds the line `Unattended-Upgrade::Origins-Pattern:: "origin=Google LLC";`. `sudo unattended-upgrade --dry-run -d` lists the origins it allows.

## Local-only state

This is a public repository. Secrets, identities, SSH configuration, runtime-mutated agent settings, host-specific audit notes, histories, caches, logs, and application runtime state remain untracked and are not backed up: a new machine needs `~/.ssh`, `~/.aws/config`, `~/.aws/credentials`, `~/.gitconfig.local`, `~/.zsh_aliases.local`, `~/.zsh_secrets` (including `TFY_API_KEY` and `TFY_BASE_URL`), `~/.claude/settings.json`, `~/.codex/config.toml`, `~/.gemini/antigravity-cli/settings.json`, `~/.gemini/config/config.json`, `~/.config/gmail/` (`client.json` + machine-local `token.json`), and any `known-state.local.md` files, whichever the old one has, copied from it or created again. The local untracked `.git/hooks/pre-commit` hook guards staged commits against credentials, private endpoints, and non-public addresses. Put shell secrets and private endpoints in `~/.zsh_secrets`, local/work aliases in `~/.zsh_aliases.local`, and Git identity, credential helper, and signing key in `~/.gitconfig.local`. The first two are sourced automatically when present; the third is pulled in by the tracked `.gitconfig`, which also points `gpg.ssh.allowedSignersFile` at the untracked `~/.ssh/allowed_signers`; commits sign without that file, but verifying them needs it. Fastfetch reads `~/.config/fastfetch/logo.png`, an untracked per-host symlink: link it to the tracked logo for the machine with `ln -sf logo.m4.png ~/.config/fastfetch/logo.png`. mise reads `~/.config/mise/config.toml`, also an untracked per-host symlink: link it with `ln -sf config.m4.toml ~/.config/mise/config.toml` (`config.i9.toml` on i9), then run `mise install`.
