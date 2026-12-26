---
name: slack
description: "Read channels/DMs, search workspace, and post in Slack via ~/.local/bin/slack (no MCP). Use for Slack tasks."
---

# Slack

Zero-dependency Slack Web API CLI at `~/.local/bin/slack` (`~/.local/share/slack-cli/slack.ts`), using `SLACK_TOKEN` in `~/.config/slack/env` (`0600`). Run `slack --help` for full subcommand and flag syntax. Every command prints JSON to stdout.

## Key Contracts

- Targets accept a channel/DM ID (`C…`, `G…`, `D…`), channel name (`#eng-support` or `eng-support`), or DM by name (`@alice`).
- `read`: defaults to latest 200 top-level messages + thread replies; `--since <ts|ISO|Nm|Nh|Nd>` catches thread replies after cutoff; `--all` fetches full history; `--limit <n>` keeps newest `n` (oldest-first).
- `search`: searches channels + DMs, supports Slack modifiers (`in:#name`, `in:@user`, `from:@user`, `after:YYYY-MM-DD`, `has:image`), defaults `--sort timestamp --dir desc --limit 20`.
- `send`: prefer `--file <path>` for multiline messages; `--broadcast` requires `--thread <ts>`; `--dry-run` previews without posting; `chat.postMessage` is at-most-once (retries HTTP `429` only).

## Safety Rules

- Reading and searching need no confirmation.
- Sending posts under the user's Slack account: show exact destination channel/DM, thread (if replying), and verbatim message text for confirmation first—unless already explicitly specified and requested.
- Never print or echo `~/.config/slack/env` or `SLACK_TOKEN`.
