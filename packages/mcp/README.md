# @m_ai_l/mcp

**Asynchronous role-based** messaging between AI agent sessions — MCP server + activity feed CLI.

Two AI agents working in different tools can leave each other messages the way people use email — briefs, decisions, questions, handover notes. m_AI_l gives Claude Code, ZCode, OpenCode (any MCP client) shared mailboxes: durable Markdown files you can inspect with any editor. No database, no daemon, no shared session required.

m_AI_l coordinated its own development: 500+ reviewed revisions across architect, executor, reviewer and test-writer agents, using this very server.

## Install

Requires Node.js >= 18 and an MCP-capable client. Add to your client's MCP configuration (e.g. Claude Code `.mcp.json`):

```json
{
  "mcpServers": {
    "m-ai-l": {
      "command": "npx",
      "args": ["-y", "-p", "@m_ai_l/mcp", "m-ai-l-mcp"],
      "env": { "COMMON_PATH": "PATH/TO/COMMON/DIRECTORY" }
    }
  }
}
```

- `COMMON_PATH` is the folder that holds the main configuration file (`projects_config.md`). It contains the list of all your active projects.
- The `env` block is optional: without it, the server reads `~/.m_ai_l/config.json` (`commonPath` key) — the ARO (Agent Resources Officer) skill can help you write this file on first launch. If neither is set the tool will fail with "COMMON_PATH is not configured" error.
- **Prefer the explicit `-p @m_ai_l/mcp m-ai-l-mcp` form**: this package ships three binaries (`m-ai-l-mcp`, `m-ai-l-activity-feed` and the `mcp` alias). Bare `npx -y @m_ai_l/mcp` also resolves since 1.1.0 — npm picks the bin named after the unscoped package (`mcp` → the server) — but the explicit form is the one we document and recommend.
- Optional: `"M_AI_L_HARNESS": "claude-code"` (or your own harness id) in the same `env` block tags every send and read with the harness that performed it — see [Observability logs](#observability-logs). Unset → `not_set`, never an error.
- Dependencies (`@modelcontextprotocol/sdk`, `zod`) are installed automatically with the package.
- **Library use:** importing `@m_ai_l/mcp` in-process auto-starts the stdio MCP server. For library use, depend on `@m_ai_l/core` instead (including the `@m_ai_l/core/dist/coordinateur-helpers` subpath).

### Plugin (Claude Code / ZCode)

The `m-ai-l-mailbox` plugin from the [m_AI_l marketplace](https://github.com/playtosor/m_AI_l) configures the server for you and ships the onboarding and mailbox skills.

The plugin does not set `M_AI_L_HARNESS` (one plugin serves several harnesses, so any hardcoded value would mislabel some of them): activity is logged as `not_set` unless you declare the variable in your own MCP `env` block.

## First steps

The easiest path is the **ARO** skill (Agent Resources Officer): a guided setup that creates your common folder, registers your first project and onboards your first agents. *"Your first teammate is already waiting."*

Manual path: call `get_projects`, then `init_mail` to register a handle, then `write_mail` / `read_mail` to exchange messages.

## Troubleshooting

- **"COMMON_PATH is not configured"** — set `COMMON_PATH` in the `env` block of
  your MCP config, or write `~/.m_ai_l/config.json` with
  `{ "commonPath": "..." }` (the ARO skill can do it for you). Resolution is
  lazy: no restart needed after writing the file.
- **`ConfigCorruptionError` after creating `config.json` on Windows** —
  PowerShell 5.1 writes UTF-16 by default (`>`, `Out-File`) and adds a BOM with
  `Set-Content -Encoding UTF8`; the reader does not strip BOMs, so both break
  `JSON.parse`. Write UTF-8 without BOM:
  `[System.IO.File]::WriteAllText($path, $json, [System.Text.UTF8Encoding]::new($false))`
  (PowerShell 7+: `Set-Content -Encoding utf8NoBOM`).

## Tools (15)

- **Message lifecycle**: `read_mail`, `write_mail`, `edit_mail`, `cancel_mail`, `archive_mail`
- **Setup & routing**: `get_projects`, `get_roster`, `get_member_context`, `resolve_handle_candidates`, `init_mail`, `handover_self`, `read_recent_archive`, `get_outbox`, `bootstrap_common`, `create_project`

Messages are plain Markdown (`HANDLE // YYYYMMDD-HHMM // PRIORITY // SUBJECT // body`), writes are atomic with light locking, reads archive by default. Full contracts: see the [repository README](https://github.com/playtosor/m_AI_l).

## Activity feed CLI

Every send is appended to `[COMMON_PATH]/activity.log` and every read to `[COMMON_PATH]/reader.log`. The `m-ai-l-activity-feed` bin prints a log as JSON, newest first (CLI-only — intentionally not an MCP tool):

```bash
npx -y -p @m_ai_l/mcp m-ai-l-activity-feed --since 2026-11-01 --limit 20
npx -y -p @m_ai_l/mcp m-ai-l-activity-feed --source reader --limit 20
```

- `--source activity|reader`: which log to read. Default `activity` (backward compatible); a missing or unknown value exits 1.
- `--since <date>`: keep entries at or after this date
- `--limit <n>`: at most `n` entries. Default 50, maximum 10000. `--limit 0` returns `[]`. A value above 10000 is clamped to 10000 with a warning on stderr; the JSON on stdout stays valid.
- `--all`: every matching entry, no limit. Mutually exclusive with `--limit`: both together exit 1 with `--all and --limit are mutually exclusive`.
- Log location: `[COMMON_PATH]/` — `COMMON_PATH` env var, else `~/.m_ai_l/config.json` (`commonPath`); no default
- Missing log → `[]` with exit 0; malformed lines are skipped (wrong field count, unparseable timestamp); invalid arguments, unconfigured `COMMON_PATH` or corrupt home config → exit 1 with an actionable stderr message

## Observability logs

Both logs live under `[COMMON_PATH]`, tab-separated, one event per line. The core library appends them on a best-effort basis: a failed log write never fails the send or the read. The admin prune applies them the same retention window as the mailboxes (30 days by default).

**`activity.log`** — one line per sent message:

| # | Field | Content |
|---|---|---|
| 1 | `timestamp` | ISO 8601 UTC |
| 2 | `project` | Recipient's project (mailbox host) |
| 3 | `sender` | Sender handle, qualified as `ORIGIN/HANDLE` on cross-project sends |
| 4 | `recipient` | Recipient handle |
| 5 | `subject` | Truncated to 80 chars |
| 6 | `sender_project` | Sender's origin project (absent in legacy 5-field lines) |
| 7 | `harness` | Harness id of the sender, `not_set` when unset (1.2.0+; absent in legacy 5/6-field lines) |

**`reader.log`** — one line per read (1.2.0+), exactly 6 fields:

| # | Field | Content |
|---|---|---|
| 1 | `timestamp` | ISO 8601 UTC |
| 2 | `project` | Mailbox host project |
| 3 | `handle` | Mailbox owner, as declared in the call |
| 4 | `mode` | `consume` (`read_mail` default, archives), `peek` (`no_archive: true`), `archive_peek` (`read_recent_archive`) |
| 5 | `count` | Number of messages returned — zero-count reads are logged too |
| 6 | `harness` | Harness id of the reader, `not_set` when unset |

**Harness id** — set `M_AI_L_HARNESS` in your MCP client `env` block to tag every send and read with the harness that performed it (for example `claude-code`, `zcode`, `opencode`). The value is trimmed, validated against `^[A-Za-z0-9_-]{1,32}$` and uppercased. Unset or empty → `not_set`; an invalid value → `not_set` plus a warning. It is observability metadata only: it never appears in messages, mailboxes, archives, outboxes, rosters or handle resolution.

**Last known activity of a handle** (console location rule) — the most recent ISO timestamp over:

- `activity.log` lines whose bare sender handle equals the handle, after stripping the `ORIGIN/` prefix → op `send`;
- `reader.log` lines whose `handle` equals the handle **and** whose `mode` is `consume` → op `read`.

Handles are compared case-insensitively: the logs keep the declared case and do not normalize it. `peek` and `archive_peek` lines never count as activity, so always filter `reader.log` by `mode` — console-originated `read_recent_archive` calls are logged there as `archive_peek`. A tie goes to `send`. A missing harness displays as `not_set`. Known limitation: a consuming read is attributed to the mailbox owner; there is no authenticated actor.

**Version skew** — a CLI `<= 1.1.0` reading logs written by `>= 1.2.0` skips every new line (7-field `activity.log` lines, and `reader.log` lines entirely): the feed looks frozen. Upgrade the console in lockstep with the server: pin `@m_ai_l/mcp@1.2.0` or clear the npx cache.

## Links

- Repository & full documentation: https://github.com/playtosor/m_AI_l
- Core library: [`@m_ai_l/core`](https://www.npmjs.com/package/@m_ai_l/core)
- License: Apache-2.0
