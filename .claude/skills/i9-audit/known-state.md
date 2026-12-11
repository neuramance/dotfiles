# i9 known state

Host-specific security posture, firewall and exposure baselines, cloud/account IDs, internal or client services, other host users, accepted decisions with infrastructure details, and open findings live in `known-state.local.md` (gitignored because this repository is public).

## Public notes

- `/tmp` is tmpfs (RAM-backed); keep build output and secondary git worktrees on disk.
- Podman's `conmon` logs container stderr at error priority; `catatonit -P` is podman's rootless pause process.
- `needrestart` defers user sessions, `dbus.service`, `networkd-dispatcher.service`, and `unattended-upgrades.service` by default; `containerd.service` is also deferred because running `containerd-shim-runc-v2` processes keep the old binary until each container restarts.
- `zsh` 5.9-8ubuntu3 has an upstream use-after-free in `deletejob` → `deletefilelist` on unmatched globs in pipelines (fixed upstream in zsh 5.9.1; Ubuntu Launchpad #2169067).
- `known-state.local.md` is the authoritative per-host baseline on `i9`; confirm every entry against live evidence on each audit run.
