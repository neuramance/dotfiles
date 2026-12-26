---
name: dr-vault
description: "Back up, verify, or restore untracked m4 MacBook and i9 server secrets/configs to and from your personal 1Password Personal vault via `dr-vault` (`~/.local/bin/dr-vault`). Use whenever asked to back up machine secrets, verify disaster-recovery backups, or restore a replaced/reinstalled m4 or i9 machine."
---

# Machine Disaster Recovery (`dr-vault`)

`~/.local/bin/dr-vault` backs up, verifies, and restores untracked machine secrets and local-only configs between `m4` / `i9` and your personal 1Password (`my.1password.com`) **`Personal`** vault (never `Agent-Secrets`, never corporate/work 1Password).

## Commands

```sh
dr-vault backup m4 --dry-run
dr-vault backup i9 --dry-run
dr-vault backup m4 && dr-vault backup i9

dr-vault verify m4 && dr-vault verify i9

dr-vault restore m4 --dry-run
dr-vault restore m4
dr-vault restore i9 --dry-run
dr-vault restore i9
```

## How It Works

- Targets personal `my.1password.*` via `OP_BIOMETRIC_UNLOCK_ENABLED=true` (override account with `OP_DR_ACCOUNT`, vault with `OP_DR_VAULT`, default `Personal`).
- Streams `.tar.gz` archives directly over stdin to/from 1Password `Document` items tagged `dr-backup,<host>` (no unencrypted temp files, `COPYFILE_DISABLE=1` + `--no-mac-metadata` on macOS, `umask 077` on extract).
- Core bundles (`m4-core`, `i9-core`, `i9-op-agent`, `gmail-neuramance`, `gmail-personal`) are built in; host-private project bundles live in untracked `~/.config/dr-vault/extra.tsv` (`<DR: title>\t<m4|i9|both>\t<base-dir>\t<space-separated rel paths>`), which is itself backed up inside `<host>-core` and restored before extra bundles run.

## New-Machine Restore Order

1. Clone `https://github.com/neuramance/dotfiles.git` into `$HOME` and run `bash ~/.config/scripts/mac-setup.sh` (macOS) or `apt-setup.sh` (i9).
2. Sign into personal 1Password CLI (`op`) with desktop app integration or `op account add`.
3. Preview and restore:
   ```sh
   dr-vault restore <m4|i9> --dry-run
   dr-vault restore <m4|i9>
   ```
4. macOS only: load SSH key into Keychain (`ssh-add --apple-use-keychain ~/.ssh/id_ed25519`; passphrase is in `Personal`).
5. Recreate host symlinks (`~/.config/mise/config.toml`, `~/.config/fastfetch/logo.png`) and re-auth any excluded work-only OAuth tokens separately.

## Safety Rules

- Never store DR backups in `Agent-Secrets` or copy `gmail-personal` onto Linux (`dr-vault` refuses non-macOS targets).
- Never print or inspect secret file contents when running backup/verify/restore; verify with `dr-vault verify <host>` or `--dry-run` (lists paths and modes only).
- Keep work/corporate tokens out of personal 1Password backups.
