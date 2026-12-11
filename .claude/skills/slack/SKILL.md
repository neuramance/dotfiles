---
name: slack
description: "Read channels and DMs, search workspace-wide, and post messages as the user in Slack through the Slack Web API (`slack` CLI in `~/.local/bin/slack`), without any MCP server. Use across any repo whenever asked to read Slack channels or DMs, check a support/project channel, search Slack history, or post/reply to a Slack message."
---

# Slack

Global zero-dependency Slack Web API CLI at `~/.local/bin/slack`, authenticated with `SLACK_TOKEN` (`xoxp-…`) in
`~/.config/slack/env` (`0600`). Works identically across all repositories in both `agy` and Claude Code with zero MCP
servers.

## Commands

Every command prints JSON to stdout. Targets accept a channel/DM ID (`C…`, `G…`, `D…`), a channel name
(`#eng-support` or `eng-support`), or a DM by person name (`@alice`, `@bob`).

### List channels and DMs

```sh
slack channels
slack channels --all
slack dms
slack dms --limit 20
```

### Workspace-wide search (channels + DMs)

```sh
slack search "login error"
slack search "from:@bob after:2026-12-01" --sort timestamp --dir asc --limit 50
slack search "deploy" --channel eng-support
```

Supports all Slack search modifiers (`in:#name`, `in:@user`, `from:@user`, `after:YYYY-MM-DD`, `has:image`, etc.).
Defaults to `--sort timestamp --dir desc --limit 20`.

### Read a channel or DM

```sh
slack read eng-support
slack read eng-support --since 7d --limit 30
slack read @alice --limit 20
slack read D01234567 --since 24h
```

- Default (`recent`): latest 200 top-level messages + their thread replies.
- `--since <ts|ISO|Nm|Nh|Nd>`: catches every message and thread reply at or after the cutoff, including replies on older
  threads.
- `--all`: full history + all threads.
- `--limit <n>`: keeps the newest `n` messages (printed oldest-first).

### Read a single thread

```sh
slack thread eng-support 1700000000.000000
```

### Send a message or thread reply (posts as you)

```sh
slack send eng-support --text "Fixed in production."
slack send @alice --file /path/to/message.txt
slack send eng-support --file /path/to/message.txt --thread 1700000000.000000 --broadcast
slack send eng-support --text "Preview" --dry-run
```

- Prefer `--file <path>` for multiline or formatted messages to avoid shell quoting bugs.
- `--broadcast` requires `--thread <ts>`.
- `chat.postMessage` is at-most-once: retries only HTTP `429` (`Retry-After`), never timeouts, dropped connections, or
  `5xx`.

## Safety Rules

- **Reading and searching** channels and DMs need no confirmation.
- **Sending a message posts under your personal Slack account**: always show the user the exact destination channel or
  DM, thread (if replying), and verbatim message text and get confirmation first—unless the user already specified the
  exact destination and wording and asked you to send it.
- Never print or echo `~/.config/slack/env` or `SLACK_TOKEN`.
