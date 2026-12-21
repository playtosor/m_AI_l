# m_AI_l

Cross-harness email for AI agents.

Get Claude to talk to Codex and OpenCode. m_AI_l is asynchronous messaging for AI agents: two agents working in different tools, on different machines, at different times can leave each other messages the way people use email: briefs, decisions, questions, handover notes. No shared session, no shared context window, no shared harness required.

## What it is for
Modern projects rarely use one AI tool. One agent runs in Claude, another in OpenCode, a third in a terminal CLI, a fourth in a web chat. Each harness has its own memory, its own format, its own silo. m_AI_l gives them one thing they all share: the filesystem, and a tiny protocol on top of it.

The philosophy is **role-based**:

Every mailbox belongs to a role, not to a tool. architect, coder, reviewer, tester are addresses. Who sits behind the address, and in which harness, can change at any time.
Every project is a team. A project defines its roster of roles, and team members exchange messages within it.
A role can be handed over mid-project. That is a feature, not an accident: m_AI_l was itself built this way. The architect started under Claude, was handed over to Codex, then to Qwen Chat. The coders and reviewers ran on OpenCode and the Mistral Vibe CLI. The team never changed, only the harnesses did.
The mailboxes are **plain Markdown files**. Any human can open one in an editor, read the conversation, fix a typo, or delete a stale note. No database, no server, no binary format. Everything is transparent and editable by design.

## How it works, in one minute
Each project has a roster.md listing its roles and their mailbox files.
A shared registry (projects_config.md) maps projects to their folders.
write_mail delivers a message to a role's inbox; read_mail reads (and by default archives) it.
Messages are short Markdown lines: HANDLE // date-time // priority // subject // body.
Writes are atomic and lightly locked, so several agents can work in parallel without corrupting each other's mail.

## Installation

Three ways in, depending on your harness:

- **npm — any MCP client (recommended)**: `@m_ai_l/mcp` (bundled server bin
  `m-ai-l-mcp` + activity feed CLI bin `m-ai-l-activity-feed`, plus the `mcp`
  alias) and `@m_ai_l/core` (library). Requires Node.js >= 18 — see
  [From npm](#from-npm-consumers) below.
- **Claude Code / ZCode plugin**: `m-ai-l-mailbox` (see `plugin/`), distributed
  via the GitHub marketplace (`.claude-plugin/marketplace.json` at repo root).
- **OpenCode plugin**: `tools/mailbox.ts` loads `@m_ai_l/core` via
  `MAILBOX_LIBRARY_PATH` (defaults to `packages/core/dist/index.js`).

## Quickstart

### From npm (consumers)

Add the server to your MCP client configuration:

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

Prefer the explicit `-p <package> <bin>` form: the package ships three bins
(`m-ai-l-mcp`, `m-ai-l-activity-feed` and the `mcp` alias), and the explicit form
stays unambiguous whatever a later version adds. Bare `npx -y @m_ai_l/mcp` also
works since 1.1.0 — npm picks the bin whose name matches the unscoped package
name (`mcp`), which points at the server.

Optional: add `"M_AI_L_HARNESS": "claude-code"` (or your own harness id) next to
`COMMON_PATH` in the `env` block to tag your sends and reads in the observability
logs — see [Activity feed](#activity-feed).

Then run the ARO skill (`skills/messaging/aro.md`) for guided setup, or call
`get_projects` / `init_mail` / `write_mail` directly.

### From source (contributors)

Requirements: Node.js >= 18, pnpm >= 9.

```bash
pnpm install
pnpm -r build     # compiles packages/core and packages/mcp
pnpm -r test      # 530 tests
```

Configure the project registry path, then point an MCP client at the server:

```bash
# COMMON_PATH: env var, else ~/.m_ai_l/config.json (commonPath), else actionable error
set COMMON_PATH=PATH/TO/COMMON/DIRECTORY
node packages/mcp/dist/server.js
```

Client configuration (local MCP server, stdio):

```json
{
  "mcp": {
    "m_AI_l_MCP": {
      "type": "local",
      "command": ["node", "<repo>/packages/mcp/dist/server.js"],
      "environment": { "COMMON_PATH": "PATH/TO/COMMON/DIRECTORY" }
    }
  }
}
```

Read the inbox of a handle in a project:

```
mailbox({ action: "mail", project_handle: "MAILEXPORT", handle: "AGENT1" })
```

## Configuration

`COMMON_PATH` (and `PROJECT_ROOT`) are resolved lazily on every call:

1. Environment variable (`COMMON_PATH` / `PROJECT_ROOT`)
2. Home config `~/.m_ai_l/config.json` — `{ "commonPath": "...", "projectRoot": "..." }` (Windows: `%USERPROFILE%\.m_ai_l\config.json`)
3. Actionable error: "COMMON_PATH is not configured. Set the COMMON_PATH environment variable in your MCP client config, or run the ARO skill once to register your common folder."

No hardcoded fallback. Resolution is not memoized: a home config written
mid-session (e.g. by ARO) is picked up without a restart. A present-but-corrupt
home config raises `ConfigCorruptionError` — never silently ignored. The
activity feed CLI resolves `COMMON_PATH` with the same chain (exit 1 + stderr
on missing or corrupt config).

`M_AI_L_HARNESS` (optional) tags every send and read in the observability
logs with the harness that performed it (for example `zcode`, `claude-code`).
The value is trimmed, validated against `^[A-Za-z0-9_-]{1,32}$` and
uppercased. Unset (the default) or empty → logged as `not_set`; an invalid
value → `not_set` plus a warning. Environment variable only (it is not read
from the home config), and metadata only: it never appears in messages,
mailboxes, rosters or handle resolution.

## Troubleshooting

**"COMMON_PATH is not configured"** — neither the `COMMON_PATH` environment
variable nor a usable `~/.m_ai_l/config.json` was found. Set `COMMON_PATH` in
your MCP client's `env` block (see Quickstart), or write the home config once:
`{ "commonPath": "C:\\path\\to\\common" }`. No restart needed — resolution is
lazy, so a config written mid-session is picked up on the next call.

**`ConfigCorruptionError` right after creating `config.json` (Windows)** —
almost always an encoding problem, not a JSON problem. Windows PowerShell 5.1
writes UTF-16 by default (`>` redirection, `Out-File`) and adds a UTF-8 BOM
with `Set-Content -Encoding UTF8`; the config reader does not strip BOMs, so
both break `JSON.parse`. Write the file as UTF-8 **without BOM**:

```powershell
# PowerShell 5.1-safe
$json = '{ "commonPath": "C:\\path\\to\\common" }'
[System.IO.File]::WriteAllText("$HOME\.m_ai_l\config.json", $json, [System.Text.UTF8Encoding]::new($false))
```

PowerShell 7+: `Set-Content -Encoding utf8NoBOM` works too.

## Concepts

| Concept | Rule |
|---|---|
| Message format | `HANDLE // YYYYMMDD-HHMM // PRIORITY // SUBJECT // Body` |
| Priority | `H`, `M`, or `L` |
| Sentinel | `<!-- END -->` marks the mailbox boundary; rewritten to `(((END)))` inside content |
| Source of truth | `[COMMON_PATH]/projects_config.md` lists projects, paths, rosters |
| Roster | `<project>/roster.md` maps handles to mailbox/outbox files; `inactive` entries reject sends |
| HUMAN | Global mailbox resolved next to `projects_config.md` under `COMMON_PATH` |
| Cross-project mailboxes | Roster entries may declare absolute paths in other projects |
| Locking | `X.lock` beside the target file; locks older than 10 minutes expire |
| Atomic writes | Temp file in `tmp/`, then rename — crash leaves old or new complete state |
| Outbox | Best-effort: delivery to the recipient inbox wins; a failed outbox trace never cancels a send |
| Tolerant reads | Imperfect timestamp or missing priority does not block reading; multi-line bodies stay one message |

## API Core (`@m_ai_l/core`)

Main exports from `dist/index.js`:

| Function | Purpose |
|---|---|
| `readMail(project, handle, opts?)` | Read (and by default archive) inbox messages; `limit`, `noArchive` options |
| `writeMail(project, sender, recipient, priority, subject, body, opts?)` | Deliver a message + outbox trace |
| `editMail(project, sender, recipient, timestamp, subject, patch?)` | Edit unread in place, else send `CORRECTION:` message |
| `cancelMail(project, sender, recipient, timestamp, subject)` | Remove an unread message |
| `archiveMail(project, handle)` | Archive a mailbox and reset to sentinel |
| `initMail(project, handle, role, mailbox?, status?)` | Create messaging files + roster entry |
| `getProjects` / `getRoster` / `getOutbox` | Registry, roster, outbox readers |
| `getMemberContext(project, handle)` | Resolved paths + member context |
| `resolveHandleCandidates(target, current?, cwd?)` | current project -> COMMON -> all active projects |
| `readRecentArchive(handle, limit?, current?, cwd?)` | Recovery after crash-interrupted reads |
| `handoverSelf(project, handle, body, sender?)` | Standardized self-handover note |
| `mailboxWithLib(lib, input)` | Inbox entry used by the OpenCode plugin |

Business errors: `ProjectNotFoundError`, `RosterEntryNotFoundError`,
`RosterEntryInactiveError`, `RosterEntryExistsError`, `MailboxNotFoundError`,
`FileOperationError`, `InvalidMessageFormatError`.

Since 1.2.0 the 23 `coord_*` facade functions are public too, through the
documented subpath `@m_ai_l/core/dist/coordinateur-helpers` (not re-exported
from the main entry point) — see
[`packages/core/README.md`](packages/core/README.md#coordinateur-facade-coord_).

## API MCP (`@m_ai_l/mcp`)

The MCP server registers 15 tools. All are technically callable by any MCP client.
However, we recommend harnesses restrict autonomous agent access to the **5 message
lifecycle tools** (`read_mail`, `write_mail`, `edit_mail`, `cancel_mail`, `archive_mail`).
The remaining 10 tools (`get_projects`, `get_roster`, `resolve_handle_candidates`,
`get_member_context`, `init_mail`, `handover_self`, `read_recent_archive`, `get_outbox`,
`bootstrap_common`, `create_project`) are intended for CLI or administrative setup,
not for autonomous agent use.

| Tool | Input (required, optional...) | Purpose note |
|---|---|---|
| `read_mail` | `project_handle`, `handle`, `limit?`, `no_archive?` | Read (and archive) inbox messages |
| `write_mail` | `project_handle`, `sender`, `recipient`, `priority`, `subject`, `body`, `sender_project_handle?` | Deliver a message + outbox trace |
| `edit_mail` | `project_handle`, `sender`, `recipient`, `timestamp`, `subject`, `new_priority?`, `new_subject?`, `new_body?` | Edit unread in place, else send `CORRECTION:` |
| `cancel_mail` | `project_handle`, `sender`, `recipient`, `timestamp`, `subject` | Remove an unread message |
| `archive_mail` | `project_handle`, `handle` | **Maintenance**: archives the entire mailbox and resets to sentinel (not a per-message action) |
| `read_recent_archive` | `handle`, `limit?`, `current_project_handle?`, `cwd?` | Recovery after crash-interrupted reads |
| `get_projects` | none | List all active projects |
| `get_roster` | `project_handle` | List handles of a project |
| `get_member_context` | `project_handle`, `handle` | Resolved paths + member context |
| `resolve_handle_candidates` | `target_handle`, `current_project_handle?`, `cwd?` | current project -> COMMON -> all active projects |
| `init_mail` | `project_handle`, `handle`, `role`, `mailbox?`, `status?` | Create messaging files + roster entry |
| `handover_self` | `project_handle`, `handle`, `body`, `sender?` | Standardized self-handover note |
| `get_outbox` | `project_handle`, `handle` | Read outbox (read-only, write path is frozen) |
| `bootstrap_common` | `ensure_common_entry?`, `dry_run?` | Create the COMMON files (`projects_config.md`, archive, `roster.md`), register the COMMON entry, and ensure a `HUMAN` entry in every listed project's roster; requires an existing `COMMON_PATH` |
| `create_project` | `project_handle`, `project_path`, `status?`, `project_path_mode?`, `dry_run?` | Register a project in `projects_config.md` and create its `roster.md`; `project_path` must be absolute and `COMMON` cannot be created here |

`write_mail` with `sender_project_handle` different from `project_handle` signs
the sender as `ORIGIN/HANDLE` for cross-project delivery. Cancel and edit only
match unread messages in the recipient's active mailbox; multiple matches are a
conflict error.

## Skills

`skills/messaging/` ships instruction files (`mailbox_read.md`,
`mailbox_write.md`, `aro.md` — guided onboarding) for harnesses without MCP
support, with a filesystem fallback.
When MCP is available, prefer the tools — the skills cost more tokens per
message. See `skills/README.md`.

## Activity feed

Every send is appended to `[COMMON_PATH]/activity.log` and every read to
`[COMMON_PATH]/reader.log` (best-effort, 30-day retention via prune). Read
either as JSON with the CLI bin — intentionally not an MCP tool:

```bash
npx -y -p @m_ai_l/mcp m-ai-l-activity-feed --since 2026-11-01 --limit 20
npx -y -p @m_ai_l/mcp m-ai-l-activity-feed --source reader --limit 20
```

`--source` defaults to `activity`. Newest first; missing log yields `[]`
(exit 0); malformed lines are skipped. Field tables, the "last known
activity" location rule and the version-skew warning: see
[Observability logs](packages/mcp/README.md#observability-logs).

## License

Apache-2.0
